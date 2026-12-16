// Marker names mirror scripts/categorize.py (_INTERNAL_NOTE_MARKER_CHECKS).
// The broad stored_claim_comparison and draft_review_status phrases, bare
// "user agent", and verification_remark are left out on purpose here.

type MarkerCheck = { name: string; test: (text: string) => boolean };

const USER_AGENT =
  /official-UA|default-UA|browser UA|user-agent/i;
const HASH_STATUS =
  /\bunhashed\b|hash is unstable|unstable[\s\S]{0,40}hash|hash unstable|\bcontent_hash\b/i;
const HTTP_STATUS =
  /\bHTTP\s+\d{3}\b|\breturned\s+(?:403|404|429|503)\b|\bwas a 404\b|JavaScript shell/i;
const SOURCE_SHORT_ID = /\bS\d{2,3}\b/;
const DRAFT_REVIEW =
  /stay an unhashed draft|stays an unhashed draft|this source and claim stay/i;
const STORED_COLUMN =
  /\bpublication_date\b|\brelationship_date\b|\breview_status\b|\bbody_ai_suggested\b/i;
const STORED_CLAIM = /already stored|existing approved/i;

const CHECKS: MarkerCheck[] = [
  { name: "user_agent_remark", test: (text) => USER_AGENT.test(text) },
  { name: "hash_status", test: (text) => HASH_STATUS.test(text) },
  { name: "http_status", test: (text) => HTTP_STATUS.test(text) },
  { name: "source_short_id", test: (text) => SOURCE_SHORT_ID.test(text) },
  { name: "draft_review_status", test: (text) => DRAFT_REVIEW.test(text) },
  { name: "stored_column_name", test: (text) => STORED_COLUMN.test(text) },
  { name: "stored_claim_comparison", test: (text) => STORED_CLAIM.test(text) },
];

export function internalNoteMarkers(text: string): string[] {
  const found: string[] = [];
  for (const check of CHECKS) {
    if (check.test(text)) found.push(check.name);
  }
  return found;
}