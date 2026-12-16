export type EntityQueueFilter = "review" | "approved" | "rejected" | "untagged";

export function entityQueueHref(filter: EntityQueueFilter): string {
  if (filter === "review") return "/drafts/entities";
  if (filter === "untagged") return "/drafts/entities?filter=untagged";
  return `/drafts/entities?status=${filter}`;
}

export function parseEntityQueueFilter(value: string): EntityQueueFilter {
  if (value === "approved" || value === "rejected" || value === "untagged") return value;
  return "review";
}
