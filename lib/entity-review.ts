// Pure checks for entity approval. The messages match assert_entity_approvable
// and admin_update_draft_entity.

import { canonicalEntityKind } from "./categorize-task";
import {
  APPROVE_ENTITY_DESCRIPTION,
  ENTITY_DESCRIPTION_LIMIT,
  entityDescription,
  entityKindProblem,
  entityNameProblem,
} from "./confirmed-edit";

export { APPROVE_ENTITY_DESCRIPTION, ENTITY_DESCRIPTION_LIMIT };

export const ENTITY_DESCRIPTION_HINT =
  "One or two plain sentences: what it is and its role in DLT. Up to 400 characters.";

export const SHORT_ID_PATTERN = /^[A-Z0-9][A-Z0-9_]{1,23}$/;

export const ALSO_APPROVE_ENTITIES = "Also approve the new entities";

export const ALSO_APPROVE_ENTITIES_HELP =
  "I checked name, kind, jurisdiction and description of the entities marked Draft above.";

export type EntityApprovalFields = {
  name: string;
  kind: string;
  jurisdiction: string;
  description: string;
};

export type DraftEntityEdit = {
  rpc: "admin_update_draft_entity";
  args: {
    p_id: string;
    p_name: string;
    p_kind: string;
    p_jurisdiction: string | null;
    p_description: string | null;
    p_short_id: string | null;
  };
};

// GB and Global are rewritten per " / " token. Other codes stay as written.
export function normalizeJurisdiction(value: string): string {
  const clean = value.trim().replace(/\s+/g, " ");
  if (clean === "") return "";
  return clean
    .split(" / ")
    .map((token) => {
      if (token === "GB") return "UK";
      if (token === "Global") return "International";
      return token;
    })
    .join(" / ");
}

// The first problem, in the same order as assert_entity_approvable. Null when
// the entity can be approved. A short ID is not required.
export function entityApprovalProblems(entity: EntityApprovalFields): string | null {
  if (canonicalEntityKind(entity.kind) !== entity.kind) {
    return "an entity kind must be one of the 14 canonical kinds";
  }
  if (entity.name.trim() === "") return "an entity name is required";
  if (entity.jurisdiction.trim() === "") return "a jurisdiction is required";
  for (const token of entity.jurisdiction.split(" / ")) {
    const piece = token.trim();
    if (piece === "GB") return "Use UK, not GB.";
    if (piece === "Global") return "Use International, not Global.";
  }
  const description = entity.description.trim();
  if (description.length < 1 || description.length > ENTITY_DESCRIPTION_LIMIT) {
    return APPROVE_ENTITY_DESCRIPTION;
  }
  return null;
}

export function isOpenEntity(status: string): boolean {
  return status === "draft" || status === "needs_review";
}

// The detail page disables Approve and shows this reason when the entity
// would fail assert_entity_approvable.
export function entityApproveState(entity: EntityApprovalFields): {
  disabled: boolean;
  reason: string | null;
} {
  const reason = entityApprovalProblems(entity);
  return { disabled: reason !== null, reason };
}

export type ApproveSelectedLine = {
  name: string;
  approved: boolean;
  problem: string | null;
};

export function approveSelectedResult(rows: ApproveSelectedLine[]): {
  ok: boolean;
  error: string;
  detail: string;
  summary: string;
} {
  const label = (name: string) => (name.trim() !== "" ? name.trim() : "This entity");
  const lines = rows.map((row) =>
    row.approved ? `${label(row.name)} approved` : `${label(row.name)}: ${row.problem ?? "not approved"}`,
  );
  const failed = rows.some((row) => !row.approved);
  const approved = rows.filter((row) => row.approved);
  const summary =
    approved.length === 0 ? "" : `${approved.length} approved: ${approved.map((row) => label(row.name)).join(", ")}`;
  return {
    ok: !failed,
    error: failed ? lines.join(" ") : "",
    detail: lines.join("\n"),
    summary: failed ? "" : summary,
  };
}

export function entityStatusLabel(status: string): "Draft" | "Approved" | "Rejected" {
  if (status === "approved") return "Approved";
  if (status === "rejected") return "Rejected";
  return "Draft";
}

// Who to show on a log row. An email wins. A migration or ingest has no actor.
export function reviewActorLabel(
  actor: string | null,
  actorRole: string | null,
  email: string | null,
): string {
  if (email && email.trim() !== "") return email.trim();
  if (!actor && actorRole === "ingest") return "ingest";
  if (!actor) return "migration";
  return actor;
}

export function draftEntityEdit(input: {
  id: string;
  name: string;
  kind: string;
  jurisdiction: string;
  description: string;
  shortId: string;
}): { error: string } | DraftEntityEdit {
  const nameProblem = entityNameProblem(input.name);
  if (nameProblem) return { error: nameProblem };
  const kind = input.kind.trim().replace(/\s+/g, " ");
  const kindProblem = entityKindProblem(kind);
  if (kindProblem) return { error: kindProblem };
  const jurisdiction = normalizeJurisdiction(input.jurisdiction);
  if (jurisdiction.length > 80) return { error: "a jurisdiction is at most 80 characters" };
  const description = entityDescription(input.description);
  if (description !== null && description.length > ENTITY_DESCRIPTION_LIMIT) {
    return { error: "A description is at most 400 characters." };
  }
  const shortId = input.shortId.trim();
  if (shortId !== "" && !SHORT_ID_PATTERN.test(shortId)) {
    return { error: "A short ID is 2 to 24 characters: A-Z, 0-9, and underscore." };
  }
  return {
    rpc: "admin_update_draft_entity",
    args: {
      p_id: input.id,
      p_name: input.name.trim().replace(/\s+/g, " "),
      p_kind: kind,
      p_jurisdiction: jurisdiction === "" ? null : jurisdiction,
      p_description: description,
      p_short_id: shortId === "" ? null : shortId,
    },
  };
}
