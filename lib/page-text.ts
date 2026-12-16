import { publicHttpsUrl } from "./hash-url";
import { publicationDateText } from "./publication-date";

export { publicationDateText } from "./publication-date";

const MAX_BYTES = 1_000_000;
const MAX_REDIRECTS = 3;
const TEXT_LIMIT = 12_000;

function decode(value: string): string {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&rsquo;|&#8217;/gi, "’")
    .replace(/&lsquo;|&#8216;/gi, "‘")
    .replace(/&rdquo;|&#8221;/gi, "”")
    .replace(/&ldquo;|&#8220;/gi, "“")
    .replace(/&ndash;|&#8211;/gi, "–")
    .replace(/&mdash;|&#8212;/gi, "—")
    .replace(/&#(\d+);/g, (_match, digits: string) => {
      const code = Number(digits);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
    })
    .replace(/\s+/g, " ")
    .trim();
}

function skipParagraph(text: string): boolean {
  return /cookie|privacy policy|skip to/i.test(text);
}

function pageDate(html: string): string {
  const marked =
    html.match(
      /<meta[^>]+(?:property|name)=["'](?:article:published_time|date|pubdate|dc\.date)["'][^>]*content=["']([^"']+)["']/i,
    ) ??
    html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:article:published_time|date|pubdate|dc\.date)["']/i,
    ) ??
    html.match(/<time[^>]+datetime=["']([^"']+)["']/i);
  return publicationDateText(marked?.[1] ?? "");
}

export function articleText(html: string): { title: string; text: string; publicationDate: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decode(titleMatch[1]).slice(0, 300) : "";
  const without = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ");
  const paragraphs = [...without.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((match) => decode(match[1]))
    .filter((paragraph) => paragraph.length >= 40 && !skipParagraph(paragraph));
  let text = paragraphs.join("\n\n");
  if (text.length < 80) {
    text = decode(without);
  }
  if (text.length > TEXT_LIMIT) text = text.slice(0, TEXT_LIMIT);
  return { title, text, publicationDate: pageDate(html) };
}

export async function readPublicPage(
  raw: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ title: string; text: string; publicationDate: string } | { error: string }> {
  let current = raw.trim();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const checked = await publicHttpsUrl(current);
    if ("error" in checked) return checked;
    let response: Response;
    try {
      response = await fetchImpl(checked.href, {
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
        headers: { "user-agent": "dlt-finance-admin" },
      });
    } catch {
      return { error: "The page could not be read. Nothing was saved." };
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || hop === MAX_REDIRECTS) {
        return { error: "The page redirected too many times. Nothing was saved." };
      }
      current = new URL(location, checked.href).toString();
      continue;
    }
    if (!response.ok) {
      return { error: `The page returned HTTP ${response.status}. Nothing was saved.` };
    }
    const type = response.headers.get("content-type") ?? "";
    if (type !== "" && !/text\/html|text\/plain|application\/xhtml/i.test(type)) {
      return { error: "The page is not an HTML article. Nothing was saved." };
    }
    const reader = response.body?.getReader();
    if (!reader) return { error: "The page had no text to read. Nothing was saved." };
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel();
        return { error: "The page is too large to read. Nothing was saved." };
      }
      chunks.push(value);
    }
    const html = new TextDecoder().decode(Buffer.concat(chunks));
    const article = articleText(html);
    if (article.text.trim() === "") {
      return { error: "The page had no text to read. Nothing was saved." };
    }
    return article;
  }
  return { error: "The page redirected too many times. Nothing was saved." };
}
