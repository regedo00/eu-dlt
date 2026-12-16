import type { TimelineRow } from "./timeline-rows";

const ROME = "Europe/Rome";

/** Calendar date YYYY-MM-DD for "now" in the given IANA time zone. */
export function todayYmdInTimeZone(timeZone: string = ROME): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
}

/** First calendar day of the claim's timeline period (year / month / day precision). */
export function timelinePeriodStartYmd(raw: string): string | null {
  const value = raw.trim();
  if (value === "") return null;
  if (/^\d{4}$/.test(value)) return `${value}-01-01`;
  const month = /^(\d{4})-(\d{2})$/.exec(value);
  if (month) return `${month[1]}-${month[2]}-01`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return null;
}

/** True when the claim period starts after `todayYmd` (excludes forward-dated guidance). */
export function isTimelineDateAfterToday(raw: string, todayYmd: string): boolean {
  const start = timelinePeriodStartYmd(raw);
  if (start == null) return false;
  return start > todayYmd;
}

export function filterTimelineRowsThroughToday(
  rows: readonly TimelineRow[],
  todayYmd: string = todayYmdInTimeZone(),
): TimelineRow[] {
  return rows.filter((row) => !isTimelineDateAfterToday(row.dateRaw, todayYmd));
}