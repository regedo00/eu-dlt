// The timeline date of a claim: the first non-empty of these five columns, in
// this order. docs/timeline-data-model.md states the rule. A source keeps its
// own publication_date; it is not a claim date.

export type ClaimDates = {
  relationshipDate?: string;
  publishedAt: string;
  adoptedAt: string;
  applicableFrom: string;
  observedAt: string;
};

export function linkDate(row: ClaimDates): string {
  return row.relationshipDate || row.publishedAt || row.adoptedAt || row.applicableFrom || row.observedAt || "";
}
