import { LEGAL_STATES } from "./approval";
import {
  bodyIsExampleOnly,
  canonicalEntityKind,
  kindStoreError,
  acceptedRelation,
  partyName,
  relationWordError,
  relationWordProblem,
  sentenceCount,
  titleText,
} from "./categorize-task";
import { normalizeEntityName } from "./maintenance";
import { publicationDateText } from "./publication-date";
import { sourceUrlProblem } from "./urls";

const CLAIM_KEY_PREFIXES = ["manual", "categorize", "import"] as const;
const SOURCE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Same strings as public.source_claim_key. Slot 1 is prefix-uuid.
// Slot 2 and up are prefix-uuid-n.
export function sourceClaimKey(prefix: string, sourceId: string, slot: number): string {
  if (!CLAIM_KEY_PREFIXES.includes(prefix as (typeof CLAIM_KEY_PREFIXES)[number])) {
    throw new Error("unknown claim key prefix");
  }
  if (!SOURCE_UUID.test(sourceId)) throw new Error("a claim key needs a source");
  if (!Number.isInteger(slot) || slot < 1) throw new Error("a claim key slot starts at 1");
  const key = `${prefix}-${sourceId.toLowerCase()}`;
  return slot === 1 ? key : `${key}-${slot}`;
}

export type DraftInsert =
  | { error: string }
  | {
      rpc: "admin_insert_draft";
      args: {
        p_url: string;
        p_title: string | null;
        p_relation: string;
        p_legal_state: string;
        p_body: string;
        p_locator: string;
        p_from_entity_name: string;
        p_from_entity_kind: string;
        p_to_entity_name: string;
        p_to_entity_kind: string;
        p_publication_date: string | null;
        p_from_entity_jurisdiction: string | null;
        p_to_entity_jurisdiction: string | null;
      };
    };

function partyKind(value: string): string | null {
  const text = value.trim().split(/\s+/).filter(Boolean).join(" ");
  if (text === "" || text.length > 80 || /[.!?]$/.test(text)) return null;
  return text;
}

export function draftInsert(input: {
  url: string;
  title: string;
  relation: string;
  legalState: string;
  body: string;
  locator: string;
  entityName: string;
  entityKind: string;
  otherEntityName: string;
  otherEntityKind: string;
  publicationDate?: string;
  entityJurisdiction?: string;
  otherEntityJurisdiction?: string;
}): DraftInsert {
  const url = input.url.trim();
  const title = titleText(input.title);
  const relationWord = relationWordProblem(input.relation, input.entityName, input.otherEntityName);
  const relation = acceptedRelation(input.relation, input.entityName, input.otherEntityName);
  const legalState = input.legalState.trim();
  const body = input.body.trim().split(/\s+/).filter(Boolean).join(" ");
  const locator = input.locator.trim();
  const entityName = partyName(input.entityName);
  const otherEntityName = partyName(input.otherEntityName);
  const entityKindText = partyKind(input.entityKind);
  const otherEntityKindText = partyKind(input.otherEntityKind);
  const publicationDate = publicationDateText(input.publicationDate ?? "");
  const entityJurisdiction = partyKind(input.entityJurisdiction ?? "");
  const otherEntityJurisdiction = partyKind(input.otherEntityJurisdiction ?? "");
  const entityKind = entityKindText === null ? null : canonicalEntityKind(entityKindText);
  const otherEntityKind = otherEntityKindText === null ? null : canonicalEntityKind(otherEntityKindText);
  const unmapped = [entityKindText, otherEntityKindText].filter(
    (kind, index): kind is string => kind !== null && [entityKind, otherEntityKind][index] === null,
  );
  if (unmapped.length > 0) return { error: kindStoreError(unmapped) };

  const urlProblem = sourceUrlProblem(url);
  if (urlProblem) return { error: urlProblem };
  if (relationWord !== null) return { error: relationWordError(relationWord) };
  if (
    relation === null ||
    (title !== null && relation.toLowerCase() === title.toLowerCase())
  ) {
    return { error: "Relation must be a short verb phrase for the document." };
  }
  if (!LEGAL_STATES.includes(legalState as (typeof LEGAL_STATES)[number])) {
    return { error: "Choose a legal state." };
  }
  if (
    body === "" ||
    body.length > 4000 ||
    (sentenceCount(body) !== 2 && sentenceCount(body) !== 3) ||
    bodyIsExampleOnly(body)
  ) {
    return { error: "Abstract must be two or three sentences on the document." };
  }
  if (locator === "" || locator.length > 500) return { error: "Locator is required." };
  if (title === null) return { error: "The document title is required." };
  if (
    entityName === null ||
    otherEntityName === null ||
    entityKind === null ||
    otherEntityKind === null ||
    entityName.toLowerCase() === otherEntityName.toLowerCase()
  ) {
    return { error: "The claim needs the publisher and the subject." };
  }

  return {
    rpc: "admin_insert_draft",
    args: {
      p_url: url,
      p_title: title,
      p_relation: relation,
      p_legal_state: legalState,
      p_body: body,
      p_locator: locator,
      p_from_entity_name: entityName,
      p_from_entity_kind: entityKind,
      p_to_entity_name: otherEntityName,
      p_to_entity_kind: otherEntityKind,
      p_publication_date: publicationDate === "" ? null : publicationDate,
      p_from_entity_jurisdiction: entityJurisdiction,
      p_to_entity_jurisdiction: otherEntityJurisdiction,
    },
  };
}

export type DraftClaimInput = {
  relation: string;
  legalState: string;
  body: string;
  locator: string;
  entityName: string;
  entityKind: string;
  otherEntityName: string;
  otherEntityKind: string;
  entityJurisdiction?: string;
  otherEntityJurisdiction?: string;
  bodyAiSuggested: boolean;
};

export type DraftClaimsInsert =
  | { error: string }
  | {
      rpc: "admin_insert_draft_claims";
      args: {
        p_url: string;
        p_title: string | null;
        p_publication_date: string | null;
        p_claims: {
          from_entity_name: string;
          from_entity_kind: string;
          from_entity_jurisdiction: string | null;
          to_entity_name: string;
          to_entity_kind: string;
          to_entity_jurisdiction: string | null;
          relation: string;
          legal_state: string;
          body: string;
          locator: string;
          body_ai_suggested: boolean;
        }[];
      };
    };

// One source and 1 to 3 claims. Each claim goes through draftInsert.
// Two claims with the same parties, relation, and legal state are refused.
export function draftClaimsInsert(input: {
  url: string;
  title: string;
  publicationDate?: string;
  claims: DraftClaimInput[];
}): DraftClaimsInsert {
  if (input.claims.length < 1 || input.claims.length > 3) {
    return { error: "A hot article saves 1 to 3 claims. Nothing was saved." };
  }
  const packed = input.claims.map((claim) =>
    draftInsert({
      url: input.url,
      title: input.title,
      publicationDate: input.publicationDate,
      relation: claim.relation,
      legalState: claim.legalState,
      body: claim.body,
      locator: claim.locator,
      entityName: claim.entityName,
      entityKind: claim.entityKind,
      otherEntityName: claim.otherEntityName,
      otherEntityKind: claim.otherEntityKind,
      entityJurisdiction: claim.entityJurisdiction,
      otherEntityJurisdiction: claim.otherEntityJurisdiction,
    }),
  );
  const failed = packed.find((item): item is { error: string } => "error" in item);
  if (failed) return failed;
  const ready = packed.filter((item): item is Exclude<DraftInsert, { error: string }> => !("error" in item));
  const seen = new Set<string>();
  for (const item of ready) {
    const key = [
      normalizeEntityName(item.args.p_from_entity_name),
      normalizeEntityName(item.args.p_to_entity_name),
      item.args.p_relation.trim().toLowerCase(),
      item.args.p_legal_state.trim(),
    ].join("\n");
    if (seen.has(key)) return { error: "Two claims are the same. Nothing was saved." };
    seen.add(key);
  }
  const first = ready[0];
  if (!first) return { error: "A hot article saves 1 to 3 claims. Nothing was saved." };
  return {
    rpc: "admin_insert_draft_claims",
    args: {
      p_url: first.args.p_url,
      p_title: first.args.p_title,
      p_publication_date: first.args.p_publication_date,
      p_claims: ready.map((item, index) => ({
        from_entity_name: item.args.p_from_entity_name,
        from_entity_kind: item.args.p_from_entity_kind,
        from_entity_jurisdiction: item.args.p_from_entity_jurisdiction,
        to_entity_name: item.args.p_to_entity_name,
        to_entity_kind: item.args.p_to_entity_kind,
        to_entity_jurisdiction: item.args.p_to_entity_jurisdiction,
        relation: item.args.p_relation,
        legal_state: item.args.p_legal_state,
        body: item.args.p_body,
        locator: item.args.p_locator,
        body_ai_suggested: input.claims[index]?.bodyAiSuggested === true,
      })),
    },
  };
}
