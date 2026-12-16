import { MAX_TERM_LENGTH, MAX_TERMS } from "./constants.ts";

export type TermResult =
  | { ok: true; terms: string[] }
  | { ok: false; message: string };

/**
 * Turn user text into safe search terms.
 * Lowercase, split on whitespace, keep letters, digits, hyphen and dot.
 * Apostrophe (U+0027) and the right single quotation mark (U+2019) become
 * spaces, so "Banca d'Italia" stays three words. Other punctuation is removed.
 * Stored names are not passed through this function: search compares each
 * term to the name as written. Drop empty terms. Cap the count and the
 * length of each term. The message never includes the original text.
 */
export function sanitizeTerms(raw: string): TermResult {
  const terms: string[] = [];
  const prepared = raw.toLowerCase().replace(/[\u0027\u2019]/g, " ");
  for (const part of prepared.split(/\s+/)) {
    const kept = part.replace(/[^\p{L}\p{N}.-]+/gu, "");
    // A run of dots or hyphens is punctuation, not a term.
    if (kept === "" || !/[\p{L}\p{N}]/u.test(kept)) continue;
    terms.push(kept.slice(0, MAX_TERM_LENGTH));
    if (terms.length === MAX_TERMS) break;
  }
  if (terms.length === 0) {
    return {
      ok: false,
      message: "No searchable term remains after punctuation is removed.",
    };
  }
  return { ok: true, terms };
}

/** Escape LIKE wildcards and the PostgREST star alias. Backslash first. */
export function escapeLikeWildcards(value: string): string {
  return value.replace(/[\\%_*]/g, (ch) => `\\${ch}`);
}

/**
 * Wrap a PostgREST filter value so commas, dots and parentheses stay inside it.
 * PostgREST strips one backslash inside double quotes, so a LIKE escape (\% \_ \\)
 * has to be written with the backslash doubled, and a quote is \", not "".
 * A trailing backslash that is not doubled becomes a PostgreSQL 400.
 */
export function quotePostgrestValue(value: string): string {
  const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/** One OR group: ilike %term% across the given columns. The term must already be sanitised. */
export function orIlikeContains(columns: readonly string[], term: string): string {
  const pattern = quotePostgrestValue(`%${escapeLikeWildcards(term)}%`);
  return columns.map((column) => `${column}.ilike.${pattern}`).join(",");
}

/**
 * Case-insensitive exact match on name, or on one alias in aliases_text.
 * aliases_text is "alias | alias". The name is escaped and quoted.
 */
export function nameOrAliasFilter(name: string): string {
  const escaped = escapeLikeWildcards(name);
  const exact = quotePostgrestValue(escaped);
  const lead = quotePostgrestValue(`${escaped} | %`);
  const tail = quotePostgrestValue(`% | ${escaped}`);
  const mid = quotePostgrestValue(`% | ${escaped} | %`);
  return [
    `name.ilike.${exact}`,
    `aliases_text.ilike.${exact}`,
    `aliases_text.ilike.${lead}`,
    `aliases_text.ilike.${tail}`,
    `aliases_text.ilike.${mid}`,
  ].join(",");
}
