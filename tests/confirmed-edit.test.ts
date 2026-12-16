import assert from "node:assert/strict";
import test from "node:test";
import {
  APPROVE_ENTITY_DESCRIPTION,
  DESCRIPTION_TOO_LONG,
  confirmedClaimEdit,
  confirmedEntityEdit,
  confirmedListPath,
  confirmedSourceEdit,
  entityKindOptions,
  entityKindProblem,
} from "../lib/confirmed-edit";
import { CANONICAL_KIND_LABELS } from "../lib/categorize-task";
import { dbMessage, ENTITY_THEME_DUPLICATE, THEME_DUPLICATE } from "../lib/db-message";
import { CANONICAL_ENTITY_KINDS, kindColor } from "../lib/network";

const id = "11111111-1111-4111-8111-111111111111";

function packed(call: { error: string } | { rpc: string; args: object }): string {
  return JSON.stringify(call);
}

test("confirmed list paths stay on the approved lists", () => {
  assert.equal(confirmedListPath("claims"), "/confirmed");
  assert.equal(confirmedListPath("entities"), "/confirmed?tab=entities");
  assert.equal(confirmedListPath("sources", "saved"), "/confirmed?tab=sources&notice=saved");
  assert.equal(confirmedListPath("claims", "saved"), "/confirmed?notice=saved");
  assert.equal(confirmedListPath("suggestions"), "/confirmed");
});

test("a claim edit sends only the relation", () => {
  const call = confirmedClaimEdit(` ${id} `, "  reports   on ");
  assert.equal("error" in call, false);
  if ("error" in call) return;
  assert.equal(call.rpc, "admin_edit_confirmed");
  assert.deepEqual(call.args, { p_target: "claim", p_id: id, p_relation: "reports on" });
  const body = packed(call);
  assert.equal(body.includes("review_status"), false);
  assert.equal(body.includes("legal_state"), false);
  assert.equal(body.includes("rights_class"), false);
  assert.equal(body.includes("last_verified_at"), false);
  assert.equal(
    "error" in confirmedClaimEdit(id, "This deal is an example of a minibond."),
    true,
  );
  assert.equal("error" in confirmedClaimEdit("not-a-uuid", "reports on"), true);
});

test("an entity edit sends name, kind, and description", () => {
  const call = confirmedEntityEdit({
    id,
    name: "  European Commission (DG FISMA) ",
    kind: " EU institution ",
    description: "  Proposed the package.  ",
  });
  assert.equal("error" in call, false);
  if ("error" in call) return;
  assert.deepEqual(call.args, {
    p_target: "entity",
    p_id: id,
    p_name: "European Commission (DG FISMA)",
    p_kind: "EU institution",
    p_description: "Proposed the package.",
  });
  const cleared = confirmedEntityEdit({
    id,
    name: "European Commission (DG FISMA)",
    kind: "EU institution",
    description: "   ",
  });
  assert.equal("error" in cleared, true);
  if (!("error" in cleared)) return;
  assert.equal(cleared.error, APPROVE_ENTITY_DESCRIPTION);
  const tooLong = confirmedEntityEdit({
    id,
    name: "European Commission (DG FISMA)",
    kind: "EU institution",
    description: "a".repeat(401),
  });
  assert.equal("error" in tooLong, true);
  if (!("error" in tooLong)) return;
  assert.equal(tooLong.error, "A description is at most 400 characters.");
  const one = confirmedEntityEdit({
    id,
    name: "European Commission (DG FISMA)",
    kind: "EU institution",
    description: "a",
  });
  assert.equal("error" in one, false);
  if ("error" in one) return;
  assert.equal(one.args.p_description, "a");
  const max = confirmedEntityEdit({
    id,
    name: "European Commission (DG FISMA)",
    kind: "EU institution",
    description: "a".repeat(400),
  });
  assert.equal("error" in max, false);
  if ("error" in max) return;
  assert.equal(max.args.p_description?.length, 400);
  assert.equal("error" in confirmedEntityEdit({ id, name: "Untitled", kind: "Regulation", description: "" }), true);
  assert.equal(
    entityKindProblem("Regulation."),
    "an entity kind must be one of the 14 canonical kinds",
  );
  assert.equal(entityKindProblem("Bank"), "an entity kind must be one of the 14 canonical kinds");
  assert.equal(entityKindProblem(""), "an entity kind is required");
  assert.deepEqual([...CANONICAL_ENTITY_KINDS], [...CANONICAL_KIND_LABELS]);
  assert.equal(CANONICAL_ENTITY_KINDS.length, 14);
  for (const kind of CANONICAL_ENTITY_KINDS) {
    assert.equal(entityKindProblem(kind), null, kind);
    assert.notEqual(kindColor(kind), "var(--c-other)", kind);
  }
  assert.equal(entityKindOptions("Issuer").length, 14);
  assert.equal(entityKindOptions("Deal")[0]?.value, "Deal");
  assert.equal("error" in confirmedEntityEdit({ id, name: "Edit From", kind: "Regulation.", description: "" }), true);
  assert.equal("error" in confirmedEntityEdit({ id, name: "---", kind: "Regulation", description: "" }), true);
  const body = packed(call);
  assert.equal(body.includes("review_status"), false);
  assert.equal(body.includes("legal_state"), false);
  assert.equal(body.includes("rights_class"), false);
  assert.equal(body.includes("last_verified_at"), false);
});

test("a source edit sends the four hand fields", () => {
  const call = confirmedSourceEdit({
    id,
    publisher: " Example Publisher ",
    title: " A confirmed source ",
    jurisdiction: " EU ",
    sourceType: " Regulation ",
  });
  assert.equal("error" in call, false);
  if ("error" in call) return;
  assert.deepEqual(call.args, {
    p_target: "source",
    p_id: id,
    p_publisher: "Example Publisher",
    p_title: "A confirmed source",
    p_jurisdiction: "EU",
    p_source_type: "Regulation",
  });
  assert.equal(
    "error" in
      confirmedSourceEdit({
        id,
        publisher: "Example Publisher",
        title: "Untitled",
        jurisdiction: "EU",
        sourceType: "Regulation",
      }),
    true,
  );
  assert.equal(
    "error" in
      confirmedSourceEdit({
        id,
        publisher: "",
        title: "A confirmed source",
        jurisdiction: "EU",
        sourceType: "Regulation",
      }),
    true,
  );
  const body = packed(call);
  assert.equal(body.includes("review_status"), false);
  assert.equal(body.includes("legal_state"), false);
  assert.equal(body.includes("rights_class"), false);
  assert.equal(body.includes("last_verified_at"), false);
});

test("a description check becomes a sentence, not the constraint name", () => {
  assert.equal(
    dbMessage(
      { code: "23514", message: 'new row violates check constraint "entities_approved_description"' },
      "fallback",
    ),
    APPROVE_ENTITY_DESCRIPTION,
  );
  assert.equal(
    dbMessage(
      { code: "23514", message: 'new row violates check constraint "entities_description_length"' },
      "fallback",
    ),
    DESCRIPTION_TOO_LONG,
  );
  assert.equal(DESCRIPTION_TOO_LONG, "A description is at most 400 characters.");
  assert.equal(
    dbMessage({ code: "23514", message: 'check constraint "entities_name_check"' }, "fallback"),
    'check constraint "entities_name_check"',
  );
});

test("a duplicate key names the theme, and a source URL keeps its sentence", () => {
  const duplicate = (constraint: string) =>
    dbMessage(
      { code: "23505", message: `duplicate key value violates unique constraint "${constraint}"` },
      "fallback",
    );
  assert.equal(duplicate("entity_themes_pkey"), ENTITY_THEME_DUPLICATE);
  assert.equal(duplicate("themes_pkey"), THEME_DUPLICATE);
  assert.equal(duplicate("themes_label_key"), THEME_DUPLICATE);
  assert.equal(duplicate("sources_url_normalized_active_uidx"), "This URL already has an open draft.");
  assert.equal(ENTITY_THEME_DUPLICATE, "This entity already has that theme. Reload and try again.");
  assert.equal(THEME_DUPLICATE, "That theme already exists.");
  assert.equal(dbMessage({ code: "42501", message: "bearer sb_secret eyJ password" }, "fallback"), "fallback");
});
