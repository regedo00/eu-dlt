import assert from "node:assert/strict";
import test from "node:test";
import { buildConfirmedGatewayBody } from "../lib/confirmed-suggestions";
import { buildGatewayBody, DEFAULT_GATEWAY_MODEL } from "../lib/maintenance";
import { loadPrompt } from "../lib/prompts";

test("each workflow sends its registry id", () => {
  const maintenance = loadPrompt("draft-maintenance");
  const confirmed = loadPrompt("confirmed-relation");
  const maintenanceBody = JSON.parse(
    buildGatewayBody(DEFAULT_GATEWAY_MODEL, { entities: [], claims: [], sources: [] }, maintenance),
  );
  const confirmedBody = JSON.parse(buildConfirmedGatewayBody(DEFAULT_GATEWAY_MODEL, [], confirmed));

  assert.equal(maintenance.id, "draft-maintenance");
  assert.equal(confirmed.id, "confirmed-relation");
  assert.deepEqual(maintenanceBody.providerOptions.gateway.tags, [maintenance.id]);
  assert.deepEqual(confirmedBody.providerOptions.gateway.tags, [confirmed.id]);
  assert.equal(maintenanceBody.messages[0].role, "system");
  assert.equal(maintenanceBody.messages[0].content, maintenance.system);
  assert.equal(confirmedBody.messages[0].content, confirmed.system);
  assert.equal(maintenanceBody.model, DEFAULT_GATEWAY_MODEL);
  assert.equal(confirmedBody.model, DEFAULT_GATEWAY_MODEL);
  assert.equal(maintenance.system.includes(maintenance.id), false);
  assert.equal(confirmed.system.includes(confirmed.id), false);
  assert.equal(maintenance.responseShape.suggestions.length, 4);
  assert.equal(confirmed.responseShape.suggestions[0].job, "relation");
  assert.equal(confirmed.responseShape.suggestions[0].claim_id, "uuid");
  assert.equal(maintenanceBody.response_format.type, "json_schema");
  assert.deepEqual(maintenanceBody.response_format.json_schema.schema, maintenance.schema);
  assert.deepEqual(confirmedBody.response_format.json_schema.schema, confirmed.schema);
  assert.deepEqual(maintenanceBody.reasoning, { effort: "low", exclude: true });
  assert.deepEqual(confirmedBody.reasoning, { effort: "low", exclude: true });
  assert.equal(JSON.stringify(confirmed.schema).includes("empty_field"), false);
  assert.equal(JSON.stringify(confirmed.schema).includes("match"), false);
  assert.equal(JSON.stringify(maintenance.schema).includes('"match"'), false);
  const hot = loadPrompt("hot-article");
  const claims = hot.schema.properties.claims;
  assert.equal(claims.minItems, 1);
  assert.equal(claims.maxItems, 3);
  assert.equal(hot.system.includes("1 to 3"), true);
});
