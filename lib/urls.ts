// English-page rule used by the weekly search. A URL with no language
// marker is a source. A marked page is a source only when the marker is the
// canonical English spelling stored on sources.url.

const EU_LANGUAGES = new Set([
  "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "ga", "hr",
  "hu", "it", "lt", "lv", "mt", "nl", "pl", "pt", "ro", "sk", "sl", "sv",
]);

const ELI_LANGUAGES: Record<string, string> = {
  bul: "bg",
  ces: "cs",
  dan: "da",
  deu: "de",
  ell: "el",
  eng: "en",
  spa: "es",
  est: "et",
  fin: "fi",
  fra: "fr",
  gle: "ga",
  hrv: "hr",
  hun: "hu",
  ita: "it",
  lit: "lt",
  lav: "lv",
  mlt: "mt",
  nld: "nl",
  pol: "pl",
  por: "pt",
  ron: "ro",
  slk: "sk",
  slv: "sl",
  swe: "sv",
};

type UrlParts = {
  ok: true;
  scheme: string;
  host: string;
  port: string | null;
  path: string;
  query: string;
};

function idnaHost(host: string): string {
  const lowered = host.toLowerCase().replace(/\.+$/, "");
  try {
    const ascii = new URL(`https://${lowered}`).hostname;
    return ascii || lowered;
  } catch {
    return lowered;
  }
}

export function sourceUrlParts(raw: string): UrlParts | { ok: false } {
  const match = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^?#]*)(?:\?([^#]*))?/.exec(raw.trim());
  if (!match) return { ok: false };
  const scheme = match[1].toLowerCase();
  if (scheme !== "http" && scheme !== "https") return { ok: false };
  const rest = match[2];
  const query = match[3] ?? "";
  const slash = rest.indexOf("/");
  let authority = slash >= 0 ? rest.slice(0, slash) : rest;
  const path = slash >= 0 ? rest.slice(slash) : "";
  if (authority === "") return { ok: false };
  const at = authority.lastIndexOf("@");
  if (at >= 0) authority = authority.slice(at + 1);
  const portMatch = /:([0-9]+)$/.exec(authority);
  let host = authority;
  let port: string | null = null;
  if (portMatch) {
    port = portMatch[1];
    host = authority.slice(0, -portMatch[0].length);
  }
  host = idnaHost(host);
  if (host === "" || host.startsWith("[")) return { ok: false };
  return { ok: true, scheme, host, port, path, query };
}

function foldQuery(query: string, host: string): string {
  if (query === "") return "";
  let decoded = query;
  try {
    decoded = decodeURIComponent(query);
  } catch {
    decoded = query;
  }
  if (decoded === "") return "";
  // CELEX values are case-insensitive. Other hosts keep the value case.
  if (host === "eur-lex.europa.eu") return decoded.toLowerCase();
  return decoded
    .split("&")
    .map((piece) => {
      const eq = piece.indexOf("=");
      if (eq === -1) return piece.toLowerCase();
      return `${piece.slice(0, eq).toLowerCase()}${piece.slice(eq)}`;
    })
    .join("&");
}

export function normalizeUrl(raw: string): string {
  const parts = sourceUrlParts(raw);
  if (!parts.ok) return raw.trim();
  let path = parts.path;
  if (path.length > 1 && path.endsWith("/")) path = path.replace(/\/+$/, "");
  const netloc = parts.port ? `${parts.host}:${parts.port}` : parts.host;
  const query = foldQuery(parts.query, parts.host);
  const base = `${parts.scheme}://${netloc}${path}`;
  return query ? `${base}?${query}` : base;
}

function recognisedPrefLang(query: string): string | null {
  if (query === "") return null;
  for (const piece of query.split("&")) {
    const eq = piece.indexOf("=");
    const key = (eq === -1 ? piece : piece.slice(0, eq)).replaceAll("+", " ").toLowerCase();
    const value = (eq === -1 ? "" : piece.slice(eq + 1)).replaceAll("+", " ").trim().toLowerCase();
    if (key === "preflang" && EU_LANGUAGES.has(value)) return value;
  }
  return null;
}

export function isEnglishSource(raw: string): boolean {
  const parts = sourceUrlParts(raw);
  if (!parts.ok || parts.host === "") return false;
  const { host, path, query } = parts;

  if (host === "eur-lex.europa.eu") {
    const legal = /\/legal-content\/([A-Za-z]{2})(?:\/|$)/.exec(path);
    if (legal && EU_LANGUAGES.has(legal[1].toLowerCase())) return legal[1] === "EN";
    const stripped = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
    if (stripped.toLowerCase().includes("/eli/")) {
      const slash = stripped.lastIndexOf("/");
      const last = stripped.slice(slash + 1);
      const lang = ELI_LANGUAGES[last.toLowerCase()];
      if (lang) return lang === "en" && last === "eng";
    }
    return true;
  }

  if (host === "www.ecb.europa.eu") {
    const marker = /\.([A-Za-z]{2})\.html$/.exec(path);
    if (!marker || !EU_LANGUAGES.has(marker[1].toLowerCase())) return true;
    return marker[1] === "en";
  }

  if (host !== "ec.europa.eu" && !host.endsWith(".ec.europa.eu")) return true;

  const pref = recognisedPrefLang(query);
  const suffixMatch = /_([A-Za-z]{2})(?:\.pdf)?$/.exec(path);
  let suffixRaw = suffixMatch?.[1] ?? null;
  let suffix = suffixRaw?.toLowerCase() ?? null;
  if (suffix && !EU_LANGUAGES.has(suffix)) {
    suffix = null;
    suffixRaw = null;
  }
  const detailMatch = /\/detail\/([A-Za-z]{2})\//.exec(path);
  let detailRaw = detailMatch?.[1] ?? null;
  let detail = detailRaw?.toLowerCase() ?? null;
  if (detail && !EU_LANGUAGES.has(detail)) {
    detail = null;
    detailRaw = null;
  }

  if (pref && pref !== "en") return false;
  if (suffix && suffix !== "en") return false;
  if (detail && detail !== "en") return false;
  if (pref === "en") return false;
  if (suffixRaw === "en" || detailRaw === "en") return true;
  if (suffix || detail) return false;
  return true;
}

export const HTTPS_URL_ERROR = "The source URL must be https.";
export const URL_PASSWORD_ERROR = "The source URL must not include a password.";
export const URL_LENGTH_ERROR = "The source URL is too long.";
export const ENGLISH_SOURCE_ERROR = "Use the English page. A non-English URL is not a source.";

export function sourceUrlProblem(raw: string): string | null {
  const url = raw.trim();
  if (!/^https:\/\//i.test(url)) return HTTPS_URL_ERROR;
  if (/:\/\/[^/?#]*@/.test(url)) return URL_PASSWORD_ERROR;
  if (url.length > 2000) return URL_LENGTH_ERROR;
  if (!isEnglishSource(url)) return ENGLISH_SOURCE_ERROR;
  return null;
}
