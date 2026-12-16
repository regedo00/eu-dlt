// Hand edits of an approved row. The same draft rules as a hot article and a
// maintenance suggestion. The call does not send review_status, legal_state,
// rights_class, or last_verified_at.

import { CANONICAL_KIND_LABELS, partyName, titleText } from "./categorize-task";
import { fieldProblem, normalizeEntityName, relationPhraseProblem } from "./maintenance";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ENTITY_DESCRIPTION_LIMIT = 400;

export const APPROVE_ENTITY_DESCRIPTION =
  "Add a short description (up to 400 characters) before approving this entity.";

export const DESCRIPTION_TOO_LONG = "A description is at most 400 characters.";

export type EditState = { error: string };

export type ConfirmedEditCall = {
  rpc: "admin_edit_confirmed";
  args: {
    p_target: "entity" | "claim" | "source";
    p_id: string;
    p_name?: string;
    p_kind?: string;
    p_description?: string | null;
    p_relation?: string;
    p_publisher?: string;
    p_title?: string;
    p_jurisdiction?: string;
    p_source_type?: string;
  };
};

export type ConfirmedList = "claims" | "entities" | "sources";

function collapse(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function confirmedList(value: string): ConfirmedList {
  if (value === "entities" || value === "sources") return value;
  return "claims";
}

export function confirmedListPath(tab: string, notice = ""): string {
  const params = new URLSearchParams();
  const list = confirmedList(tab);
  if (list !== "claims") params.set("tab", list);
  if (notice !== "") params.set("notice", notice);
  const query = params.toString();
  return query === "" ? "/confirmed" : `/confirmed?${query}`;
}

export function entityNameProblem(value: string): string | null {
  const clean = collapse(value);
  if (clean === "") return "an entity name is required";
  if (clean.length > 200) return "an entity name is too long";
  const name = partyName(clean);
  if (name === null || normalizeEntityName(name) === "") return "an entity name is required";
  return null;
}

export function entityKindProblem(value: string): string | null {
  const clean = collapse(value);
  if (clean === "") return "an entity kind is required";
  if (!(CANONICAL_KIND_LABELS as readonly string[]).includes(clean)) {
    return "an entity kind must be one of the 14 canonical kinds";
  }
  return null;
}

export function entityKindOptions(current = ""): { value: string; label: string }[] {
  const labels = CANONICAL_KIND_LABELS as readonly string[];
  const options = labels.map((kind) => ({ value: kind, label: kind }));
  const clean = collapse(current);
  if (clean !== "" && !labels.includes(clean)) {
    return [{ value: clean, label: clean }, ...options];
  }
  return options;
}

export function entityDescription(value: string): string | null {
  const clean = collapse(value);
  return clean === "" ? null : clean;
}

export function confirmedEntityEdit(input: {
  id: string;
  name: string;
  kind: string;
  description: string;
}): { error: string } | ConfirmedEditCall {
  const id = input.id.trim();
  if (!UUID.test(id)) return { error: "The entity was not found." };
  const nameProblem = entityNameProblem(input.name);
  if (nameProblem) return { error: nameProblem };
  const kindProblem = entityKindProblem(input.kind);
  if (kindProblem) return { error: kindProblem };
  const description = input.description.trim();
  if (description.length < 1) return { error: APPROVE_ENTITY_DESCRIPTION };
  if (description.length > ENTITY_DESCRIPTION_LIMIT) {
    return { error: DESCRIPTION_TOO_LONG };
  }
  const name = partyName(collapse(input.name));
  const kind = collapse(input.kind);
  if (name === null || kind === "") return { error: "an entity name is required" };
  return {
    rpc: "admin_edit_confirmed",
    args: {
      p_target: "entity",
      p_id: id,
      p_name: name,
      p_kind: kind,
      p_description: entityDescription(input.description),
    },
  };
}

export function confirmedClaimEdit(
  claimId: string,
  relation: string,
): { error: string } | ConfirmedEditCall {
  const id = claimId.trim();
  if (!UUID.test(id)) return { error: "The claim was not found." };
  const clean = collapse(relation);
  const problem = relationPhraseProblem(clean);
  if (problem) return { error: problem };
  return {
    rpc: "admin_edit_confirmed",
    args: { p_target: "claim", p_id: id, p_relation: clean },
  };
}

export function confirmedSourceEdit(input: {
  id: string;
  publisher: string;
  title: string;
  jurisdiction: string;
  sourceType: string;
}): { error: string } | ConfirmedEditCall {
  const id = input.id.trim();
  if (!UUID.test(id)) return { error: "The source was not found." };
  const publisher = collapse(input.publisher);
  const title = collapse(input.title);
  const jurisdiction = collapse(input.jurisdiction);
  const sourceType = collapse(input.sourceType);
  const publisherProblem = fieldProblem("publisher", publisher);
  if (publisherProblem) return { error: publisherProblem };
  const titleProblem = fieldProblem("title", title);
  if (titleProblem) return { error: titleProblem };
  if (titleText(title) === null) return { error: "a source title must be the document title" };
  const jurisdictionProblem = fieldProblem("jurisdiction", jurisdiction);
  if (jurisdictionProblem) return { error: jurisdictionProblem };
  const typeProblem = fieldProblem("source_type", sourceType);
  if (typeProblem) return { error: typeProblem };
  return {
    rpc: "admin_edit_confirmed",
    args: {
      p_target: "source",
      p_id: id,
      p_publisher: publisher,
      p_title: title,
      p_jurisdiction: jurisdiction,
      p_source_type: sourceType,
    },
  };
}
