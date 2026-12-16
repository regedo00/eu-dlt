import { Badge } from "@/components/ui/badge";
import { entityStatusLabel } from "@/lib/entity-review";

export function EntityStatusBadge({ status }: { status: string }) {
  const label = entityStatusLabel(status);
  const variant = label === "Approved" ? "default" : label === "Rejected" ? "destructive" : "secondary";
  return <Badge variant={variant}>{label}</Badge>;
}
