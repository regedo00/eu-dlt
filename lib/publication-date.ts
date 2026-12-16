// A year, a year-month, or a full day. A time suffix is dropped. Anything else
// is not a publication date. This file stays free of Node imports so a client
// component can use it.

export function publicationDateText(value: string): string {
  const match = value.trim().match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/);
  if (!match) return "";
  const year = match[1] ?? "";
  const month = match[2];
  const day = match[3];
  if (month === undefined) return year;
  if (day === undefined) return `${year}-${month}`;
  return `${year}-${month}-${day}`;
}

// What a reviewer may store: exactly YYYY, YYYY-MM, or YYYY-MM-DD, and a real
// month and day. The database check only tests the shape.
export function isPublicationDate(value: string): boolean {
  const match = value.trim().match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/);
  if (!match) return false;
  const year = Number(match[1]);
  if (match[2] === undefined) return year >= 1000;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return false;
  if (match[3] === undefined) return true;
  const day = Number(match[3]);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day >= 1 && day <= last;
}
