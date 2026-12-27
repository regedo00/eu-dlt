#!/usr/bin/env python3
"""Infer sources.publisher from a URL host and path.

Conservative: only known official hosts and a few path exceptions. Unknown or
ambiguous hosts return None. An existing non-empty publisher is never replaced.
"""

from __future__ import annotations

import urllib.parse

from theme_config import host_key

# Exact host keys (www. stripped) → canonical publisher string used in the DB.
_HOST_PUBLISHERS: dict[str, str] = {
    "esma.europa.eu": "ESMA",
    "eba.europa.eu": "EBA",
    "ecb.europa.eu": "ECB",
    "bankofengland.co.uk": "Bank of England",
    "fca.org.uk": "FCA",
    "afme.eu": "AFME",
    "centralbank.ie": "Central Bank of Ireland",
    "banque-france.fr": "Banque de France",
    "amf-france.org": "AMF",
    "clearstream.com": "Clearstream",
    "snb.ch": "Swiss National Bank",
    "fese.eu": "FESE",
    "eur-lex.europa.eu": "EUR-Lex",
    "bafin.de": "BaFin",
    "cssf.lu": "CSSF",
    "bancaditalia.it": "Banca d'Italia",
    "consob.it": "CONSOB",
    "esrb.europa.eu": "ESRB",
    "eiopa.europa.eu": "EIOPA",
    "digital-strategy.ec.europa.eu": "European Commission (DG CNECT)",
    "finance.ec.europa.eu": "European Commission (DG FISMA)",
    "commission.europa.eu": "European Commission",
    "consilium.europa.eu": "Council of the EU",
    "data.consilium.europa.eu": "Council of the EU",
}

_HM_TREASURY_MARKERS = (
    "/hm-treasury",
    "/government/organisations/hm-treasury",
    "/government/organisations/hm-treasury/",
)


def _path_lower(url: str) -> str:
    parts = urllib.parse.urlsplit(url.strip())
    path = parts.path or ""
    if parts.query:
        path = f"{path}?{parts.query}"
    return path.casefold()


def _host_from_url(url: str) -> str:
    host = urllib.parse.urlsplit(url.strip()).hostname
    if not host:
        return ""
    host = host.lower().rstrip(".")
    try:
        host = host.encode("idna").decode("ascii")
    except UnicodeError:
        return host_key(host)
    return host_key(host)


def infer_publisher(url: str) -> str | None:
    """Return a canonical publisher for url, or None when the host is unknown."""
    if not isinstance(url, str) or url.strip() == "":
        return None
    host = _host_from_url(url)
    if host == "":
        return None
    path = _path_lower(url)

    # Path exceptions before generic host maps.
    if host == "ec.europa.eu" or host.endswith(".ec.europa.eu"):
        if "/newsroom/eba/" in path or path.startswith("/newsroom/eba"):
            return "EBA"
        if host == "digital-strategy.ec.europa.eu":
            return "European Commission (DG CNECT)"
        if host == "finance.ec.europa.eu":
            return "European Commission (DG FISMA)"
        if host == "ec.europa.eu":
            return "European Commission"
        # Other *.ec.europa.eu subdomains without an explicit map stay unknown.
        mapped = _HOST_PUBLISHERS.get(host)
        return mapped

    if host == "bis.org" or host.endswith(".bis.org"):
        if "/fsi/" in path or path.rstrip("/").endswith("/fsi"):
            return "BIS (Financial Stability Institute)"
        if "/bcbs/" in path or "/basel_framework/" in path:
            return "BIS (Basel Committee)"
        return "BIS"

    if host == "gov.uk" or host.endswith(".gov.uk"):
        if any(marker in path for marker in _HM_TREASURY_MARKERS) or "hm-treasury" in path:
            return "HM Treasury"
        return None

    return _HOST_PUBLISHERS.get(host)


def choose_publisher(existing: str | None, url: str) -> str | None:
    """Keep an explicit publisher; otherwise infer from url (or None)."""
    if isinstance(existing, str) and existing.strip() != "":
        return existing.strip()
    return infer_publisher(url)
