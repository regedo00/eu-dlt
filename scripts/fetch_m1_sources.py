#!/usr/bin/env python3
"""Fetch the three M1 official documents and stamp the existing draft sources.

The script GETs the Pilot Regime ELI, the ESMA authorised-DLT register, and
COM(2025) 943. content_hash is the sha256 hex of the response body.
retrieved_at is the time that body was read. rights_class and last_verified_at
are not written. A response that is not HTTP 200, an empty body, or a redirect
onto another registrable domain updates nothing. No source, claim, or event
row is inserted.

Page text is not written to disk or to stdout.

EUR-Lex currently answers this client with HTTP 202. That response is not
stored. When Chrome is installed, the script loads the same URL in headless
Chrome, blocks a document navigation onto another registrable domain, and
repeats the GET. The hash is the body of the HTTP 200 from that repeat.

    DATABASE_URL=postgres://... python3 scripts/fetch_m1_sources.py
    python3 scripts/fetch_m1_sources.py --self-check

DATABASE_URL is read from the environment, not from the command line. Without
it the script still fetches and prints the hashes, and it does not connect.
psql applies the update. The database password is passed to libpq through the
environment, not as a process argument.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import http.client
import http.server
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from datetime import datetime, timezone

# The three draft rows already stored by the M0 sample. Matched on the stored
# url and celex. This script does not insert a fourth source.
TARGETS = (
    {
        "url": "https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng",
        "celex": "32022R0858",
    },
    {
        "url": "https://www.esma.europa.eu/sites/default/files/2026-01/Authorised_DLT_Market_Infrastructures.pdf",
        "celex": None,
    },
    {
        "url": "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52025PC0943",
        "celex": "52025PC0943",
    },
)

FETCH_UA = "eu-dlt-fetch/1.0"
DIRECT_TIMEOUT_SECONDS = 60
BROWSER_TIMEOUT_SECONDS = 45
MAX_REDIRECTS = 5
REDIRECT_STATUSES = {301, 302, 303, 307, 308}
HASH_RE = re.compile(r"^[0-9a-f]{64}$")
CELEX_RE = re.compile(r"^[0-9A-Z]+$")
STAMP_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?\+00:00$")

# Multi-label public suffixes. A label that is not listed here is treated as
# an ordinary top-level domain, so the registrable domain is the last two
# labels (eur-lex.europa.eu and www.esma.europa.eu are both europa.eu).
MULTI_LABEL_SUFFIXES = frozenset(
    {
        "ac.uk",
        "co.jp",
        "co.nz",
        "co.uk",
        "co.za",
        "com.au",
        "com.br",
        "com.cn",
        "com.hk",
        "com.mx",
        "com.sg",
        "com.tr",
        "com.tw",
        "gov.uk",
        "net.au",
        "org.au",
        "org.uk",
    }
)


class FetchFailure(Exception):
    def __init__(
        self,
        reason: str,
        http_status: int | None = None,
        retry_after: str | None = None,
        *,
        location: str | None = None,
    ) -> None:
        super().__init__(reason)
        self.reason = reason
        self.http_status = http_status
        self.retry_after = retry_after
        self.location = location


class Fetched:
    def __init__(
        self,
        body: bytes,
        http_status: int,
        via: str,
        retrieved_at: str,
        final_url: str | None = None,
    ) -> None:
        self.body = body
        self.http_status = http_status
        self.via = via
        self.retrieved_at = retrieved_at
        self.final_url = final_url

    @property
    def content_hash(self) -> str:
        return hashlib.sha256(self.body).hexdigest()


def registrable_domain(host: str | None) -> str:
    """eTLD+1 of host. An IP address or a single label is returned unchanged."""
    if not host:
        return ""
    host = host.lower().rstrip(".")
    try:
        host = host.encode("idna").decode("ascii")
    except UnicodeError:
        return host
    if re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", host) or ":" in host:
        return host
    labels = [label for label in host.split(".") if label]
    if len(labels) < 2:
        return host
    for index in range(1, len(labels)):
        suffix = ".".join(labels[index:])
        if suffix in MULTI_LABEL_SUFFIXES:
            return ".".join(labels[index - 1 :])
    return ".".join(labels[-2:])


def same_registrable_domain(origin_url: str, next_url: str) -> bool:
    origin = registrable_domain(urllib.parse.urlparse(origin_url).hostname)
    nxt = registrable_domain(urllib.parse.urlparse(next_url).hostname)
    return bool(origin) and origin == nxt


def _stamp() -> str:
    return datetime.now(timezone.utc).isoformat()


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # Raising is the documented way to stop the handler from following.
        raise urllib.error.HTTPError(req.full_url, code, msg, headers, fp)


_OPENER = urllib.request.build_opener(_NoRedirect)


def _decode_body(raw: bytes, content_encoding: str | None) -> bytes:
    encoding = (content_encoding or "").strip().lower()
    if encoding in ("", "identity"):
        return raw
    if encoding == "gzip":
        import gzip

        return gzip.decompress(raw)
    if encoding == "deflate":
        import zlib

        return zlib.decompress(raw)
    raise FetchFailure(f"unsupported-encoding-{encoding}")


def _url_error_is_timeout(error: urllib.error.URLError) -> bool:
    reason = error.reason
    if isinstance(reason, (TimeoutError, socket.timeout)):
        return True
    text = str(reason).lower()
    return "timed out" in text or "timeout" in text


def _read_response_body(response) -> bytes:
    try:
        return response.read()
    except TimeoutError:
        raise FetchFailure("read-timeout") from None
    except socket.timeout:
        raise FetchFailure("read-timeout") from None
    except OSError as error:
        raise FetchFailure("read-failed") from error
    except http.client.HTTPException as error:
        raise FetchFailure("read-failed") from error


def _fetch_direct_once(
    url: str,
    *,
    user_agent: str,
    cookie: str | None,
    timeout: int,
    opener,
) -> Fetched:
    """One attempt. Follow a redirect only when it stays on the same registrable domain."""
    origin = url
    current = url
    extra_cookie = cookie or ""
    for _hop in range(MAX_REDIRECTS + 1):
        headers = {
            "User-Agent": user_agent,
            "Accept": "*/*",
            "Accept-Encoding": "identity",
            "Accept-Language": "en",
        }
        if extra_cookie:
            headers["Cookie"] = extra_cookie
        request = urllib.request.Request(current, headers=headers, method="GET")
        try:
            response = opener.open(request, timeout=timeout)
        except urllib.error.HTTPError as error:
            status = error.code
            location = error.headers.get("Location") if error.headers else None
            set_cookie = error.headers.get("Set-Cookie") if error.headers else None
            try:
                error.read()
            except Exception:
                pass
            if status in REDIRECT_STATUSES:
                if not location:
                    raise FetchFailure("redirect-without-location", status) from None
                nxt = urllib.parse.urljoin(current, location)
                if not same_registrable_domain(origin, nxt):
                    raise FetchFailure("cross-domain-redirect", status, location=nxt) from None
                if set_cookie:
                    pair = set_cookie.split(";", 1)[0].strip()
                    if pair and "=" in pair:
                        extra_cookie = pair if not extra_cookie else extra_cookie + "; " + pair
                current = nxt
                continue
            retry_after = error.headers.get("Retry-After") if error.headers else None
            raise FetchFailure(f"http-{status}", status, retry_after) from None
        except urllib.error.URLError as error:
            if _url_error_is_timeout(error):
                raise FetchFailure("connect-timeout") from error
            raise FetchFailure("request-failed") from error
        else:
            raw = _read_response_body(response)
            status = getattr(response, "status", None) or response.getcode()
            retrieved_at = _stamp()
            if status in REDIRECT_STATUSES:
                location = response.headers.get("Location")
                if not location:
                    raise FetchFailure("redirect-without-location", status)
                nxt = urllib.parse.urljoin(current, location)
                if not same_registrable_domain(origin, nxt):
                    raise FetchFailure("cross-domain-redirect", status, location=nxt)
                current = nxt
                continue
            if status != 200:
                retry_after = response.headers.get("Retry-After")
                raise FetchFailure(f"http-{status}", status, retry_after)
            body = _decode_body(raw, response.headers.get("Content-Encoding"))
            if len(body) == 0:
                raise FetchFailure("empty-body", status)
            final_url = current
            report_url = getattr(response, "geturl", None)
            if callable(report_url):
                reported = report_url()
                if isinstance(reported, str) and reported.strip():
                    final_url = reported
            return Fetched(body, status, "direct", retrieved_at, final_url)
    raise FetchFailure("too-many-redirects")


def fetch_direct(
    url: str,
    *,
    user_agent: str,
    cookie: str | None = None,
    timeout: int = DIRECT_TIMEOUT_SECONDS,
    opener=None,
    sleep: Callable[[float], None] = time.sleep,
) -> Fetched:
    """GET url. Retries once after 2 s on a read or connect timeout."""
    chosen = opener if opener is not None else _OPENER
    for attempt in range(2):
        try:
            return _fetch_direct_once(
                url,
                user_agent=user_agent,
                cookie=cookie,
                timeout=timeout,
                opener=chosen,
            )
        except FetchFailure as failure:
            if failure.reason not in ("read-timeout", "connect-timeout") or attempt == 1:
                raise
            sleep(2)
    raise FetchFailure("read-timeout")


def _chrome_binary() -> str | None:
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser"):
        path = shutil.which(name)
        if path:
            return path
    return None


def _recv_exact(sock: socket.socket, count: int) -> bytes:
    chunks = []
    remaining = count
    while remaining:
        piece = sock.recv(remaining)
        if not piece:
            raise FetchFailure("browser-socket-closed")
        chunks.append(piece)
        remaining -= len(piece)
    return b"".join(chunks)


class _WebSocket:
    """A small client for the Chrome DevTools socket. No extra packages."""

    def __init__(self, url: str) -> None:
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme != "ws" or not parsed.hostname or not parsed.port:
            raise FetchFailure("browser-socket-url")
        self._sock = socket.create_connection((parsed.hostname, parsed.port), timeout=10)
        path = parsed.path or "/"
        if parsed.query:
            path = path + "?" + parsed.query
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        request = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {parsed.hostname}:{parsed.port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n"
            "\r\n"
        )
        self._sock.sendall(request.encode("ascii"))
        buffer = b""
        while b"\r\n\r\n" not in buffer:
            piece = self._sock.recv(4096)
            if not piece:
                raise FetchFailure("browser-handshake")
            buffer += piece
            if len(buffer) > 65536:
                raise FetchFailure("browser-handshake")
        head = buffer.split(b"\r\n\r\n", 1)[0].decode("iso-8859-1", "replace")
        if " 101 " not in head.split("\r\n", 1)[0]:
            raise FetchFailure("browser-handshake")

    def send_text(self, text: str) -> None:
        data = text.encode("utf-8")
        mask = os.urandom(4)
        header = bytearray([0x81])
        length = len(data)
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", length))
        header.extend(mask)
        masked = bytes(byte ^ mask[index % 4] for index, byte in enumerate(data))
        self._sock.sendall(bytes(header) + masked)

    def recv_text(self, timeout: float) -> str:
        self._sock.settimeout(timeout)
        parts: list[bytes] = []
        while True:
            first, second = _recv_exact(self._sock, 2)
            opcode = first & 0x0F
            fin = first & 0x80
            length = second & 0x7F
            if length == 126:
                length = struct.unpack("!H", _recv_exact(self._sock, 2))[0]
            elif length == 127:
                length = struct.unpack("!Q", _recv_exact(self._sock, 8))[0]
            if length > 8_000_000:
                raise FetchFailure("browser-message-too-large")
            mask = _recv_exact(self._sock, 4) if second & 0x80 else None
            payload = _recv_exact(self._sock, length) if length else b""
            if mask:
                payload = bytes(byte ^ mask[index % 4] for index, byte in enumerate(payload))
            if opcode == 0x9:
                self._send_control(0xA, payload)
                continue
            if opcode == 0x8:
                raise FetchFailure("browser-socket-closed")
            if opcode == 0xA:
                continue
            if opcode in (0x0, 0x1, 0x2):
                parts.append(payload)
                if fin:
                    return b"".join(parts).decode("utf-8", "replace")
                continue
            raise FetchFailure("browser-socket-opcode")

    def _send_control(self, opcode: int, payload: bytes) -> None:
        mask = os.urandom(4)
        masked = bytes(byte ^ mask[index % 4] for index, byte in enumerate(payload))
        frame = bytes([0x80 | opcode, 0x80 | len(payload)]) + mask + masked
        self._sock.sendall(frame)

    def close(self) -> None:
        try:
            self._sock.close()
        except OSError:
            pass


class _Browser:
    """Headless Chrome used only to satisfy a public-page check, then closed.

    The hashed bytes are not taken from Chrome. After the same URL loads,
    the script repeats the GET with urllib and hashes that response body.
    A document request whose host is on another registrable domain is failed
    before Chrome sends it.
    """

    def __init__(self) -> None:
        self._binary = _chrome_binary()
        self._proc: subprocess.Popen[bytes] | None = None
        self._profile: tempfile.TemporaryDirectory[str] | None = None
        self._ws: _WebSocket | None = None
        self._user_agent = ""
        self._next_id = 0
        self._queued: list[dict] = []

    def available(self) -> bool:
        return self._binary is not None

    def _start(self) -> None:
        if self._ws is not None:
            return
        if not self._binary:
            raise FetchFailure("browser-missing")
        self._profile = tempfile.TemporaryDirectory(prefix="dlt-finance-fetch-")
        port_sock = socket.socket()
        port_sock.bind(("127.0.0.1", 0))
        port = port_sock.getsockname()[1]
        port_sock.close()
        self._proc = subprocess.Popen(
            [
                self._binary,
                "--headless=new",
                "--no-sandbox",
                "--disable-gpu",
                "--disable-dev-shm-usage",
                "--no-first-run",
                "--disable-sync",
                "--disable-extensions",
                f"--remote-debugging-port={port}",
                "--remote-allow-origins=*",
                f"--user-data-dir={self._profile.name}",
                "about:blank",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        version = None
        deadline = time.time() + 15
        while time.time() < deadline:
            if self._proc.poll() is not None:
                raise FetchFailure("browser-exited")
            try:
                with urllib.request.urlopen(
                    f"http://127.0.0.1:{port}/json/version", timeout=1
                ) as response:
                    version = json.loads(response.read().decode("utf-8"))
                break
            except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
                time.sleep(0.1)
        if not version or "webSocketDebuggerUrl" not in version:
            raise FetchFailure("browser-devtools")
        self._user_agent = str(version.get("User-Agent") or "")
        if not self._user_agent:
            raise FetchFailure("browser-user-agent")
        self._ws = _WebSocket(version["webSocketDebuggerUrl"])

    def close(self) -> None:
        if self._ws is not None:
            self._ws.close()
            self._ws = None
        if self._proc is not None and self._proc.poll() is None:
            self._proc.terminate()
            try:
                self._proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._proc.kill()
        self._proc = None
        if self._profile is not None:
            self._profile.cleanup()
            self._profile = None

    def _send(self, method: str, params: dict | None = None, session: str | None = None) -> int:
        assert self._ws is not None
        self._next_id += 1
        message_id = self._next_id
        payload: dict = {"id": message_id, "method": method, "params": params or {}}
        if session:
            payload["sessionId"] = session
        self._ws.send_text(json.dumps(payload))
        return message_id

    def _request(self, method: str, params: dict | None = None, session: str | None = None) -> dict:
        """Send one command. Events that arrive while it is in flight are kept."""
        message_id = self._send(method, params, session)
        deadline = time.time() + 20
        while time.time() < deadline:
            incoming = json.loads(self._ws.recv_text(max(0.2, deadline - time.time())))  # type: ignore[union-attr]
            if incoming.get("id") == message_id:
                if "error" in incoming:
                    raise FetchFailure("browser-command")
                return incoming.get("result") or {}
            if incoming.get("method"):
                self._queued.append(incoming)
        raise FetchFailure("browser-command-timeout")

    def cookie_header(self, url: str) -> tuple[str, str]:
        """Load url and return (user agent, cookie header). The header is not logged."""
        self._start()
        assert self._ws is not None
        self._queued: list[dict] = []
        origin_reg = registrable_domain(urllib.parse.urlparse(url).hostname)
        target = self._request("Target.createTarget", {"url": "about:blank"})
        session = self._request(
            "Target.attachToTarget",
            {"targetId": target["targetId"], "flatten": True},
        )["sessionId"]
        self._request("Network.enable", {}, session)
        self._request("Network.setCacheDisabled", {"cacheDisabled": True}, session)
        self._request("Page.enable", {}, session)
        self._request(
            "Fetch.enable",
            {
                "patterns": [
                    {
                        "urlPattern": "*",
                        "resourceType": "Document",
                        "requestStage": "Request",
                    }
                ]
            },
            session,
        )
        nav_id = self._send(
            "Page.navigate",
            {"url": url},
            session,
        )
        pending = {nav_id}
        saw_document_200 = False
        crossed = False
        deadline = time.time() + BROWSER_TIMEOUT_SECONDS

        def handle(incoming: dict) -> None:
            nonlocal saw_document_200, crossed
            if incoming.get("id") in pending:
                pending.discard(incoming["id"])
                if incoming.get("error"):
                    raise FetchFailure("browser-command")
                return
            method = incoming.get("method")
            params = incoming.get("params") or {}
            if method == "Fetch.requestPaused":
                request_url = (params.get("request") or {}).get("url") or ""
                allowed = request_url == "about:blank" or (
                    urllib.parse.urlparse(request_url).scheme in ("http", "https")
                    and registrable_domain(urllib.parse.urlparse(request_url).hostname) == origin_reg
                )
                command = "Fetch.continueRequest" if allowed else "Fetch.failRequest"
                command_params: dict = {"requestId": params.get("requestId")}
                if not allowed:
                    crossed = True
                    command_params["errorReason"] = "BlockedByClient"
                pending.add(self._send(command, command_params, session))
                return
            if method == "Network.responseReceived" and params.get("type") == "Document":
                response = params.get("response") or {}
                response_url = response.get("url") or ""
                if response_url and response_url != "about:blank":
                    if registrable_domain(urllib.parse.urlparse(response_url).hostname) != origin_reg:
                        crossed = True
                        return
                if response.get("status") == 200:
                    saw_document_200 = True
            if method == "Page.loadEventFired" and saw_document_200:
                raise _PageLoaded()

        class _PageLoaded(Exception):
            pass

        try:
            while time.time() < deadline and not crossed:
                queued = self._queued
                self._queued = []
                if not queued:
                    try:
                        queued = [
                            json.loads(self._ws.recv_text(max(0.2, deadline - time.time())))
                        ]
                    except TimeoutError:
                        break
                for incoming in queued:
                    handle(incoming)
        except _PageLoaded:
            pass
        if crossed or not saw_document_200:
            try:
                self._request("Target.closeTarget", {"targetId": target["targetId"]})
            except FetchFailure:
                pass
            raise FetchFailure("cross-domain-redirect" if crossed else "browser-no-200")
        cookies = self._request("Network.getCookies", {"urls": [url]}, session)
        self._request("Target.closeTarget", {"targetId": target["targetId"]})
        pairs = []
        for item in cookies.get("cookies") or []:
            name = item.get("name")
            value = item.get("value")
            if name and value is not None:
                pairs.append(f"{name}={value}")
        if not pairs:
            raise FetchFailure("browser-no-cookie")
        return self._user_agent, "; ".join(pairs)


def fetch_target(url: str, browser: _Browser, jars: dict[str, tuple[str, str]]) -> Fetched:
    try:
        fetched = fetch_direct(url, user_agent=FETCH_UA)
        return fetched
    except FetchFailure as first:
        direct_error = first
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    if host in jars:
        user_agent, cookie = jars[host]
        try:
            fetched = fetch_direct(url, user_agent=user_agent, cookie=cookie)
            fetched.via = "browser"
            return fetched
        except FetchFailure:
            pass
    if not browser.available():
        raise direct_error
    user_agent, cookie = browser.cookie_header(url)
    jars[host] = (user_agent, cookie)
    fetched = fetch_direct(url, user_agent=user_agent, cookie=cookie)
    fetched.via = "browser"
    return fetched


def _sql_literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _update_script(url: str, celex: str | None, content_hash: str, retrieved_at: str) -> str:
    allowed = {item["url"] for item in TARGETS}
    if url not in allowed:
        raise FetchFailure("url-not-allowed")
    if not HASH_RE.fullmatch(content_hash) or not STAMP_RE.fullmatch(retrieved_at):
        raise FetchFailure("stamp-not-allowed")
    if celex is None:
        celex_sql = "null"
    else:
        if not CELEX_RE.fullmatch(celex):
            raise FetchFailure("celex-not-allowed")
        celex_sql = _sql_literal(celex)
    url_sql = _sql_literal(url)
    hash_sql = _sql_literal(content_hash)
    stamp_sql = _sql_literal(retrieved_at)
    return f"""
begin;
create temp table m1_before on commit drop as
select id, rights_class, last_verified_at, review_status
from sources
where url = {url_sql}
  and review_status = 'draft'
  and celex is not distinct from {celex_sql};

update sources as source_row
set content_hash = {hash_sql},
    retrieved_at = {stamp_sql}::timestamptz
from m1_before as before_row
where source_row.id = before_row.id
  and (select count(*) from m1_before) = 1;

do $$
begin
  if (select count(*) from m1_before) <> 1 then
    raise exception 'm1 fetch expected one draft source';
  end if;
  if exists (
    select 1
    from sources as source_row
    join m1_before as before_row on before_row.id = source_row.id
    where source_row.rights_class is distinct from before_row.rights_class
       or source_row.last_verified_at is distinct from before_row.last_verified_at
       or source_row.review_status is distinct from 'draft'
       or source_row.content_hash is distinct from {hash_sql}
       or source_row.retrieved_at is distinct from {stamp_sql}::timestamptz
  ) then
    raise exception 'm1 fetch left a review field changed';
  end if;
end $$;
commit;
"""


def _psql_env(database_url: str) -> dict[str, str]:
    parsed = urllib.parse.urlparse(database_url)
    if parsed.scheme not in ("postgres", "postgresql"):
        raise FetchFailure("database-url")
    env = os.environ.copy()
    env.pop("DATABASE_URL", None)
    if parsed.hostname:
        env["PGHOST"] = parsed.hostname
    if parsed.port:
        env["PGPORT"] = str(parsed.port)
    if parsed.username:
        env["PGUSER"] = urllib.parse.unquote(parsed.username)
    if parsed.password is not None:
        env["PGPASSWORD"] = urllib.parse.unquote(parsed.password)
    database = parsed.path.lstrip("/")
    if database:
        env["PGDATABASE"] = database
    query = urllib.parse.parse_qs(parsed.query)
    host = (parsed.hostname or "").lower()
    if "sslmode" in query and query["sslmode"]:
        env["PGSSLMODE"] = query["sslmode"][0]
    elif host.endswith(".supabase.co") or host.endswith(".pooler.supabase.com"):
        # The ingest URL is the session pooler and does not carry ?sslmode=.
        # Weekly search and the hand-started categorization both set it here.
        env["PGSSLMODE"] = "require"
    return env


def apply_update(database_url: str, url: str, celex: str | None, fetched: Fetched) -> None:
    if shutil.which("psql") is None:
        raise FetchFailure("psql-missing")
    script = _update_script(url, celex, fetched.content_hash, fetched.retrieved_at)
    completed = subprocess.run(
        ["psql", "-v", "ON_ERROR_STOP=1", "-q", "-X"],
        input=script,
        text=True,
        capture_output=True,
        env=_psql_env(database_url),
        check=False,
    )
    if completed.returncode != 0:
        message = (completed.stderr or completed.stdout or "").lower()
        if "expected one draft source" in message:
            raise FetchFailure("draft-not-found")
        if "review field" in message:
            raise FetchFailure("review-field-changed")
        raise FetchFailure("database-update-failed")


def _record(
    target: dict,
    *,
    outcome: str,
    fetched: Fetched | None = None,
    failure: FetchFailure | None = None,
    database: str,
) -> dict:
    row = {
        "url": target["url"],
        "celex": target["celex"],
        "outcome": outcome,
        "database": database,
    }
    if failure is not None:
        row["reason"] = failure.reason
        if failure.http_status is not None:
            row["http_status"] = failure.http_status
    if fetched is not None:
        row["http_status"] = fetched.http_status
        row["bytes"] = len(fetched.body)
        row["content_hash"] = fetched.content_hash
        row["retrieved_at"] = fetched.retrieved_at
        row["via"] = fetched.via
    return row


def run_fetch(database_url: str | None) -> list[dict]:
    browser = _Browser()
    jars: dict[str, tuple[str, str]] = {}
    rows = []
    try:
        for target in TARGETS:
            try:
                fetched = fetch_target(target["url"], browser, jars)
            except FetchFailure as failure:
                rows.append(
                    _record(target, outcome="skipped", failure=failure, database="not-updated")
                )
                continue
            if database_url:
                try:
                    apply_update(database_url, target["url"], target["celex"], fetched)
                except FetchFailure as failure:
                    rows.append(
                        _record(
                            target,
                            outcome="hashed",
                            fetched=fetched,
                            failure=failure,
                            database="not-updated",
                        )
                    )
                    continue
                rows.append(_record(target, outcome="hashed", fetched=fetched, database="updated"))
            else:
                rows.append(
                    _record(target, outcome="hashed", fetched=fetched, database="not-configured")
                )
            # Drop the body before the next document. The hash is already stored on the row.
            del fetched
    finally:
        browser.close()
        jars.clear()
    return rows


def _self_check() -> None:
    assert registrable_domain("eur-lex.europa.eu") == "europa.eu"
    assert registrable_domain("www.esma.europa.eu") == "europa.eu"
    assert registrable_domain("EUR-Lex.europa.eu.") == "europa.eu"
    assert registrable_domain("token.awswaf.com") == "awswaf.com"
    assert registrable_domain("d111.cloudfront.net") == "cloudfront.net"
    assert registrable_domain("example.co.uk") == "example.co.uk"
    assert registrable_domain("127.0.0.1") == "127.0.0.1"
    assert same_registrable_domain(
        "https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng",
        "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R0858",
    )
    assert not same_registrable_domain(
        "https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng",
        "https://token.awswaf.com/challenge.js",
    )
    assert not same_registrable_domain(
        "https://www.esma.europa.eu/sites/default/files/2026-01/Authorised_DLT_Market_Infrastructures.pdf",
        "https://example.cloudfront.net/file.pdf",
    )

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/ok":
                body = b"abcd"
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            elif self.path == "/empty":
                self.send_response(200)
                self.send_header("Content-Length", "0")
                self.end_headers()
            elif self.path == "/missing":
                body = b"nope"
                self.send_response(404)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            elif self.path == "/same":
                self.send_response(302)
                self.send_header("Location", "/ok")
                self.end_headers()
            elif self.path == "/away":
                self.send_response(302)
                self.send_header("Location", "https://example.com/other")
                self.end_headers()
            else:
                self.send_response(500)
                self.end_headers()

        def log_message(self, fmt: str, *args) -> None:
            return

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{port}"
    try:
        ok = fetch_direct(base + "/ok", user_agent="self-check", timeout=5)
        assert ok.body == b"abcd"
        assert ok.content_hash == hashlib.sha256(b"abcd").hexdigest()
        same = fetch_direct(base + "/same", user_agent="self-check", timeout=5)
        assert same.body == b"abcd"
        for path, reason in (("/empty", "empty-body"), ("/missing", "http-404"), ("/away", "cross-domain-redirect")):
            try:
                fetch_direct(base + path, user_agent="self-check", timeout=5)
            except FetchFailure as failure:
                assert failure.reason == reason, (path, failure.reason)
            else:
                raise AssertionError(path)
        script = _update_script(
            TARGETS[0]["url"],
            "32022R0858",
            hashlib.sha256(b"abcd").hexdigest(),
            "2026-11-17T00:00:00+00:00",
        )
        assert "rights_class" not in script.split("set", 1)[1].split("where", 1)[0]
        assert "last_verified_at" not in script.split("set", 1)[1].split("where", 1)[0]
        assert "insert into" not in script.lower()
    finally:
        server.shutdown()
        server.server_close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fetch the three M1 draft sources.")
    parser.add_argument(
        "--self-check",
        action="store_true",
        help="Check redirect and hash rules on a local server, then exit.",
    )
    args = parser.parse_args(argv)
    if args.self_check:
        _self_check()
        print(json.dumps({"self_check": "ok"}))
        return 0
    database_url = os.environ.get("DATABASE_URL") or None
    if database_url is not None and database_url.strip() == "":
        database_url = None
    rows = run_fetch(database_url)
    print(json.dumps({"sources": rows}, indent=2))
    hashed = [row for row in rows if row["outcome"] == "hashed"]
    updated = [row for row in rows if row["database"] == "updated"]
    if len(hashed) != len(TARGETS):
        return 1
    if database_url is None:
        return 2
    if len(updated) != len(TARGETS):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
