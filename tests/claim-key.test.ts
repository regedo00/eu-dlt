import assert from "node:assert/strict";
import test from "node:test";
import { sourceClaimKey } from "../lib/draft-insert";

const sourceId = "00000000-0000-0000-0000-000000000001";

test("source claim keys match the SQL function for slots 1 to 3", () => {
  assert.equal(sourceClaimKey("categorize", sourceId, 1), "categorize-00000000-0000-0000-0000-000000000001");
  assert.equal(sourceClaimKey("categorize", sourceId, 2), "categorize-00000000-0000-0000-0000-000000000001-2");
  assert.equal(sourceClaimKey("categorize", sourceId, 3), "categorize-00000000-0000-0000-0000-000000000001-3");
  assert.equal(sourceClaimKey("manual", sourceId, 1), "manual-00000000-0000-0000-0000-000000000001");
  assert.equal(sourceClaimKey("manual", sourceId, 2), "manual-00000000-0000-0000-0000-000000000001-2");
  assert.equal(sourceClaimKey("import", sourceId, 3), "import-00000000-0000-0000-0000-000000000001-3");
  assert.throws(() => sourceClaimKey("workbook", sourceId, 1), /unknown claim key prefix/);
  assert.throws(() => sourceClaimKey("manual", sourceId, 0), /slot starts at 1/);
});
