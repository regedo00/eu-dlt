import { entityApprovalProblems, isOpenEntity } from "./entity-review";
import { internalNoteMarkers } from "./internal-notes";
import { isPublicationDate } from "./publication-date";
import { linkDate } from "./timeline-date";

export const LEGAL_STATES = [
  "proposal",
  "adopted",
  "in_force",
  "applicable",
  "repealed",
  "guidance",
] as const;

export const RIGHTS_CLASSES = ["link_only", "summary_ok", "short_quote", "do_not_use"] as const;

export const PUBLISHABLE_RIGHTS = ["link_only", "summary_ok", "short_quote"] as const;

const HASH = /^[0-9a-f]{64}$/;

export const DATE_SHAPE_ERROR = "Use YYYY, YYYY-MM, or YYYY-MM-DD with a real month and day.";

// One linked source of a claim. For an approved source, rightsClass,
// contentHash, and publicationDate are the stored values; for an open source
// they are what the form holds.
export type ApprovalSource = {
  sourceId: string;
  shortId: string;
  sourceStatus: string;
  rightsClass: string;
  contentHash: string;
  publicationDate: string;
  locator: string;
};

export type ClaimDateFields = {
  relationshipDate: string;
  publishedAt: string;
  adoptedAt: string;
  applicableFrom: string;
  observedAt: string;
};

// relationship_date is YYYY, YYYY-MM, or YYYY-MM-DD; the other four are
// stored days, read only here.
export type ApprovalInput = ClaimDateFields & {
  claimId: string;
  legalState: string;
  body: string;
  relation: string;
  sources: ApprovalSource[];
  // True while the stored body is still AI-suggested. The box clears it.
  bodyAiSuggested?: boolean;
  confirmBody?: boolean;
  // Both ends of the claim. Omitted means this plan does not check entities.
  entities?: ApprovalEntity[];
  confirmEntities?: boolean;
};

export type ApprovalEntity = {
  entityId: string;
  name: string;
  kind: string;
  jurisdiction: string;
  description: string;
  reviewStatus: string;
};

export type ApprovalStep =
  | {
      op: "update-source";
      sourceId: string;
      rightsClass: string;
      contentHash: string;
      publicationDate: string;
    }
  | {
      op: "update-claim";
      claimId: string;
      legalState: string;
      body: string;
      relation: string;
      relationshipDate: string;
      clearBodyAiSuggested?: boolean;
    }
  | { op: "update-locator"; claimId: string; sourceId: string; locator: string }
  | { op: "promote-source"; sourceId: string }
  | { op: "promote-entity"; entityId: string }
  | { op: "promote-claim"; claimId: string };

function clean(value: string): string {
  return value.trim();
}

export function isSourceOpen(sourceStatus: string): boolean {
  return sourceStatus === "draft" || sourceStatus === "needs_review";
}

// When an entity was approved and a later step of "add this source to an
// existing claim" fails, the entity stays approved. Name it.
export function attachEntityFailure(approvedNames: string[], failure: string): string {
  const names = approvedNames.map((name) => name.trim()).filter((name) => name !== "");
  if (names.length === 0) return failure;
  const prefix = `An entity was approved (${names.join(", ")}). It stays approved. The source was not added.`;
  const detail = failure.trim();
  if (detail === "" || detail === "The source was not added.") return prefix;
  return `${prefix} ${detail}`;
}

function isPublishable(rightsClass: string): boolean {
  return PUBLISHABLE_RIGHTS.includes(rightsClass as (typeof PUBLISHABLE_RIGHTS)[number]);
}

// "S45", or "Source 2" in the editor's order, or "The source" when there is one.
export function sourceLabel(source: Pick<ApprovalSource, "shortId">, index: number, count: number): string {
  const shortId = clean(source.shortId);
  if (shortId !== "") return shortId;
  return count === 1 ? "The source" : `Source ${index + 1}`;
}

// The same rule as claim_date_from_sources in the database: among sources that
// are not rejected and have a valid date, a full day before a year-month
// before a year, then the earliest, then the lowest id.
export function dateFromSources(
  sources: Pick<ApprovalSource, "sourceId" | "sourceStatus" | "publicationDate">[],
): string {
  const dated = sources
    .map((source) => ({ id: source.sourceId, status: source.sourceStatus, date: clean(source.publicationDate) }))
    .filter((source) => source.status !== "rejected" && isPublicationDate(source.date));
  dated.sort((a, b) => {
    if (a.date.length !== b.date.length) return b.date.length - a.date.length;
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.id === b.id) return 0;
    return a.id < b.id ? -1 : 1;
  });
  return dated[0]?.date ?? "";
}

// The claim date approval would store: the claim's own dates, else the source
// date that claim_approve_defaults copies onto a claim with none.
export function approvedClaimDate(
  input: ClaimDateFields & {
    sources: Pick<ApprovalSource, "sourceId" | "sourceStatus" | "publicationDate">[];
  },
): string {
  return (
    linkDate({
      relationshipDate: clean(input.relationshipDate),
      publishedAt: clean(input.publishedAt),
      adoptedAt: clean(input.adoptedAt),
      applicableFrom: clean(input.applicableFrom),
      observedAt: clean(input.observedAt),
    }) || dateFromSources(input.sources)
  );
}

// What approving one source needs, as blockers. An approved source only needs
// a stored date, since it is not edited here.
function sourceReadyBlockers(source: ApprovalSource, label: string): string[] {
  const blockers: string[] = [];
  const publicationDate = clean(source.publicationDate);
  if (source.sourceStatus === "rejected") {
    return [`${label} is rejected. A claim cannot cite it.`];
  }
  if (!isSourceOpen(source.sourceStatus) && source.sourceStatus !== "approved") {
    return [`${label} is not an open draft.`];
  }
  if (isSourceOpen(source.sourceStatus)) {
    if (!isPublishable(clean(source.rightsClass))) {
      blockers.push(`${label}: set rights class to link_only, summary_ok, or short_quote before approval.`);
    }
    if (!HASH.test(clean(source.contentHash).toLowerCase())) {
      blockers.push(`${label}: set a sha256 content hash, or fetch the page and hash it, before approval.`);
    }
    if (publicationDate === "") {
      blockers.push(`${label}: set the source publication date before approval.`);
    } else if (!isPublicationDate(publicationDate)) {
      blockers.push(`${label} publication date: ${DATE_SHAPE_ERROR}`);
    }
  } else if (!isPublicationDate(publicationDate)) {
    blockers.push(
      `${label}: the approved source has no publication date. It cannot be set here, so this claim cannot be approved yet.`,
    );
  }
  if (clean(source.locator) === "") blockers.push(`${label}: the locator is empty.`);
  return blockers;
}

function entityBlockers(entities: ApprovalEntity[] | undefined, confirmEntities: boolean | undefined): string[] {
  if (!entities || entities.length === 0) return [];
  const blockers: string[] = [];
  const seen = new Set<string>();
  for (const entity of entities) {
    if (seen.has(entity.entityId)) continue;
    seen.add(entity.entityId);
    const name = entity.name.trim() || "This entity";
    if (entity.reviewStatus === "rejected") {
      blockers.push(`${name} is rejected. Delete this draft, or fix the name and save it again.`);
      continue;
    }
    if (!isOpenEntity(entity.reviewStatus)) continue;
    const problem = entityApprovalProblems(entity);
    if (problem) {
      blockers.push(`${name}: ${problem}. Fix it in Entities first.`);
      continue;
    }
    if (confirmEntities !== true) {
      blockers.push(`Tick 'Also approve the new entities', or approve ${name} in Entities first.`);
    }
  }
  return blockers;
}

function entitiesToPromote(entities: ApprovalEntity[] | undefined): ApprovalEntity[] {
  if (!entities) return [];
  const seen = new Set<string>();
  const open: ApprovalEntity[] = [];
  for (const entity of entities) {
    if (seen.has(entity.entityId) || !isOpenEntity(entity.reviewStatus)) continue;
    seen.add(entity.entityId);
    open.push(entity);
  }
  return open;
}

function relationshipDateBlockers(relationshipDate: string): string[] {
  if (relationshipDate !== "" && !isPublicationDate(relationshipDate)) {
    return [`Relationship date: ${DATE_SHAPE_ERROR}`];
  }
  return [];
}

export function approvalPlan(input: ApprovalInput): { blockers: string[] } | { steps: ApprovalStep[] } {
  const blockers: string[] = [];
  const legalState = clean(input.legalState);
  const body = clean(input.body);
  const relation = clean(input.relation);
  const relationshipDate = clean(input.relationshipDate);
  const count = input.sources.length;

  if (count === 0) blockers.push("This claim has no source.");
  input.sources.forEach((source, index) => {
    blockers.push(...sourceReadyBlockers(source, sourceLabel(source, index, count)));
  });
  if (!LEGAL_STATES.includes(legalState as (typeof LEGAL_STATES)[number])) {
    blockers.push("Set a legal state before approval.");
  }
  if (body === "") blockers.push("The abstract is empty.");
  const bodyMarkers = internalNoteMarkers(body);
  if (bodyMarkers.length > 0) {
    blockers.push(
      `The abstract contains an internal note (${bodyMarkers.join(", ")}). Rewrite it as public text before approval.`,
    );
  }
  input.sources.forEach((source, index) => {
    const locatorMarkers = internalNoteMarkers(clean(source.locator));
    if (locatorMarkers.length > 0) {
      blockers.push(
        `${sourceLabel(source, index, count)} locator contains an internal note (${locatorMarkers.join(", ")}). Rewrite it as public text before approval.`,
      );
    }
  });
  if (input.bodyAiSuggested === true && input.confirmBody !== true) {
    blockers.push("Check the claim text against the source and tick the box before approving.");
  }
  blockers.push(...relationshipDateBlockers(relationshipDate));
  if (approvedClaimDate(input) === "") {
    blockers.push("Set a claim date before approval: a relationship date, or a source publication date.");
  }
  blockers.push(...entityBlockers(input.entities, input.confirmEntities));
  if (blockers.length > 0) return { blockers };

  const open = input.sources.filter((source) => isSourceOpen(source.sourceStatus));
  const steps: ApprovalStep[] = [];
  for (const source of open) {
    steps.push({
      op: "update-source",
      sourceId: source.sourceId,
      rightsClass: clean(source.rightsClass),
      contentHash: clean(source.contentHash).toLowerCase(),
      publicationDate: clean(source.publicationDate),
    });
  }
  steps.push({
    op: "update-claim",
    claimId: input.claimId,
    legalState,
    body,
    relation,
    relationshipDate,
    clearBodyAiSuggested: input.confirmBody === true,
  });
  for (const source of input.sources) {
    steps.push({
      op: "update-locator",
      claimId: input.claimId,
      sourceId: source.sourceId,
      locator: clean(source.locator),
    });
  }
  for (const source of open) steps.push({ op: "promote-source", sourceId: source.sourceId });
  for (const entity of entitiesToPromote(input.entities)) {
    steps.push({ op: "promote-entity", entityId: entity.entityId });
  }
  steps.push({ op: "promote-claim", claimId: input.claimId });
  return { steps };
}

export function savePlan(
  input: ApprovalInput,
): { blockers: string[] } | { steps: ApprovalStep[] } {
  const blockers: string[] = [];
  const legalState = clean(input.legalState);
  const body = clean(input.body);
  const relation = clean(input.relation);
  const relationshipDate = clean(input.relationshipDate);
  const count = input.sources.length;

  input.sources.forEach((source, index) => {
    const label = sourceLabel(source, index, count);
    if (!isSourceOpen(source.sourceStatus)) {
      if (source.sourceStatus !== "approved") blockers.push(`${label} is not an open draft.`);
      if (clean(source.locator).length > 500) blockers.push(`${label}: the locator is too long.`);
      return;
    }
    const rightsClass = clean(source.rightsClass);
    const contentHash = clean(source.contentHash).toLowerCase();
    const publicationDate = clean(source.publicationDate);
    if (rightsClass !== "" && !RIGHTS_CLASSES.includes(rightsClass as (typeof RIGHTS_CLASSES)[number])) {
      blockers.push(`${label}: rights class is not one of the four values.`);
    }
    if (contentHash !== "" && !HASH.test(contentHash)) {
      blockers.push(`${label}: content hash must be 64 lowercase hex characters.`);
    }
    if (publicationDate !== "" && !isPublicationDate(publicationDate)) {
      blockers.push(`${label} publication date: ${DATE_SHAPE_ERROR}`);
    }
    if (clean(source.locator).length > 500) blockers.push(`${label}: the locator is too long.`);
  });
  if (legalState !== "" && !LEGAL_STATES.includes(legalState as (typeof LEGAL_STATES)[number])) {
    blockers.push("Legal state is not one of the six values.");
  }
  if (relation.length > 300) blockers.push("Relation is too long.");
  if (body.length > 4000) blockers.push("Abstract is too long.");
  blockers.push(...relationshipDateBlockers(relationshipDate));
  if (blockers.length > 0) return { blockers };

  const steps: ApprovalStep[] = [];
  for (const source of input.sources) {
    if (!isSourceOpen(source.sourceStatus)) continue;
    const rightsClass = clean(source.rightsClass);
    const contentHash = clean(source.contentHash).toLowerCase();
    const publicationDate = clean(source.publicationDate);
    if (rightsClass === "" && contentHash === "" && publicationDate === "") continue;
    steps.push({ op: "update-source", sourceId: source.sourceId, rightsClass, contentHash, publicationDate });
  }
  if (legalState !== "" || body !== "" || relation !== "" || relationshipDate !== "" || input.confirmBody === true) {
    steps.push({
      op: "update-claim",
      claimId: input.claimId,
      legalState,
      body,
      relation,
      relationshipDate,
      clearBodyAiSuggested: input.confirmBody === true,
    });
  }
  for (const source of input.sources) {
    const locator = clean(source.locator);
    if (locator === "") continue;
    steps.push({ op: "update-locator", claimId: input.claimId, sourceId: source.sourceId, locator });
  }
  return { steps };
}

export type AttachDraft = {
  claimId: string;
  reviewStatus: string;
  fromEntityId: string;
  toEntityId: string;
  sources: ApprovalSource[];
  entities?: ApprovalEntity[];
  confirmEntities?: boolean;
};

export type AttachTarget = {
  claimId: string;
  reviewStatus: string;
  fromEntityId: string;
  toEntityId: string;
  // No other claim with the same claim_key has a higher version that is not rejected.
  isCurrent: boolean;
  sourceIds: string[];
};

export type AttachCall = {
  rpc: "admin_attach_draft_source";
  args: { p_draft_claim_id: string; p_target_claim_id: string };
};

// The checks admin_attach_draft_source makes, run before the call so the
// console can say what is missing.
export function attachPlan(draft: AttachDraft, target: AttachTarget): { blockers: string[] } | AttachCall {
  const blockers: string[] = [];
  if (!isSourceOpen(draft.reviewStatus)) blockers.push("This claim is not an open draft.");
  if (draft.sources.length !== 1) {
    blockers.push("Only a draft with exactly one source can be added to another claim.");
  }
  if (
    draft.fromEntityId === "" ||
    draft.toEntityId === "" ||
    draft.fromEntityId !== target.fromEntityId ||
    draft.toEntityId !== target.toEntityId
  ) {
    blockers.push("The draft and the existing claim are not about the same two entities in the same direction.");
  }
  if (target.reviewStatus !== "approved") blockers.push("The existing claim is not approved.");
  if (!target.isCurrent) blockers.push("The existing claim is not the current version.");
  const source = draft.sources.length === 1 ? draft.sources[0] : null;
  if (source) {
    if (target.sourceIds.includes(source.sourceId)) {
      blockers.push("The existing claim already cites this source.");
    }
    blockers.push(...sourceReadyBlockers(source, sourceLabel(source, 0, 1)));
  }
  blockers.push(...entityBlockers(draft.entities, draft.confirmEntities));
  if (blockers.length > 0) return { blockers };
  return {
    rpc: "admin_attach_draft_source",
    args: { p_draft_claim_id: draft.claimId, p_target_claim_id: target.claimId },
  };
}
