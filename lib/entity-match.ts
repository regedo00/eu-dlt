import { canonicalEntityKind } from "./categorize-task";

export type EntityMatch = {
  id: string;
  name: string;
  kind: string;
  jurisdiction: string | null;
};

// Mirrors public.entity_code_is_acronym.
const MINOR_WORDS = new Set([
  "and", "of", "the", "for", "on", "in", "to",
  "de", "des", "du", "la", "le", "et", "und", "fur", "für", "di", "del", "della",
]);

function normalizeName(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function codeIsAcronym(code: string, words: string): boolean {
  const list = normalizeName(words).split(" ").filter((word) => word !== "");
  const wanted = code.trim().toLowerCase();
  if (wanted === "" || list.length === 0) return false;
  const all = list.map((word) => word[0]).join("");
  const major = list.filter((word) => !MINOR_WORDS.has(word)).map((word) => word[0]).join("");
  return wanted === all || wanted === major;
}

// Mirrors public.entity_match_key and, with sameEntitySpellings, public.
// entity_spelling_match_key: a trailing "(CODE)" is dropped only when CODE is
// the acronym of the words before it, or is the name or an alias of the same
// entity. The database decides the match, this only tells the form whether
// an edited name still means the proposed entity.
export function entityMatchKey(name: string, sameEntitySpellings: readonly string[] = []): string {
  const text = name.replace(/\u0000/g, "").trim().replace(/\s+/g, " ");
  const bracket = text.match(/^(.*\S)\s+\(([A-Za-z][A-Za-z0-9]{1,11})\)$/);
  if (bracket) {
    const [, rest, code] = bracket;
    const codeKey = normalizeName(code);
    if (
      codeIsAcronym(code, rest) ||
      sameEntitySpellings.some((spelling) => normalizeName(spelling) === codeKey)
    ) {
      return normalizeName(rest);
    }
  }
  return normalizeName(text);
}

export function defaultJurisdiction(kind: string): string {
  switch (canonicalEntityKind(kind)) {
    case "EU institution":
    case "Eurosystem project":
    case "EU digital infrastructure":
      return "EU";
    case "International body":
      return "International";
    default:
      return "";
  }
}

export function stillMatches(name: string, match: string): boolean {
  const key = entityMatchKey(name);
  return match.trim() !== "" && key !== "" && key === entityMatchKey(match);
}
