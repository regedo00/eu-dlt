// Display and sort keys for timeline dates. Stored precision is kept; nothing
// is padded to a calendar day. See docs/timeline-data-model.md.

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const YEAR_ONLY = /^\d{4}$/;
const MONTH_ONLY = /^(\d{4})-(\d{2})$/;
const DAY_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Human-readable date for the timeline table (never pads precision). */
export function formatTimelineDate(raw: string): string {
  const value = raw.trim();
  if (value === "") return "";
  if (YEAR_ONLY.test(value)) return value;
  const month = MONTH_ONLY.exec(value);
  if (month) {
    const index = Number(month[2]);
    if (index >= 1 && index <= 12) return `${MONTHS[index - 1]} ${month[1]}`;
  }
  const day = DAY_ONLY.exec(value);
  if (day) {
    const index = Number(day[2]);
    const d = Number(day[3]);
    if (index >= 1 && index <= 12 && d >= 1 && d <= 31) {
      return `${d} ${MONTHS[index - 1]} ${day[1]}`;
    }
  }
  return value;
}

/**
 * Ascending chronological sort key. A year-only value sorts after every dated
 * day in that year; a month-only value sorts after every day in that month.
 */
export function timelineSortKeyAsc(raw: string): string {
  const value = raw.trim();
  if (value === "") return "";
  if (YEAR_ONLY.test(value)) return `${value}-12-32`;
  const month = MONTH_ONLY.exec(value);
  if (month) return `${month[1]}-${month[2]}-32`;
  return value;
}

/** Descending timeline order (newest first). Imprecise dates use period-start keys. */
export function timelineSortKeyDesc(raw: string): string {
  const value = raw.trim();
  if (value === "") return "";
  if (YEAR_ONLY.test(value)) return `${value}-00-00`;
  const month = MONTH_ONLY.exec(value);
  if (month) return `${month[1]}-${month[2]}-00`;
  return value;
}

/** Descending by date, then ascending claim_key at the call site. */
export function compareTimelineDesc(left: string, right: string): number {
  const a = timelineSortKeyDesc(left);
  const b = timelineSortKeyDesc(right);
  if (a === "" && b === "") return 0;
  if (a === "") return 1;
  if (b === "") return -1;
  if (a === b) return 0;
  return a < b ? 1 : -1;
}