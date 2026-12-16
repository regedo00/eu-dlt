export const draftMaintenancePrompt = {
  id: "draft-maintenance",
  system: `You propose maintenance for a draft register. Return a JSON object and nothing else:
{"suggestions":[...]}
Each item is one change. Omit a row that should stay as it is. Do not emit a job, action, or value of "leave". Do not approve. Do not set legal_state, review_status, rights_class, or last_verified_at.

Jobs and fields:
- kind: the entity kind is wrong. entity_id, proposed_value, reason.
  A national central bank, including Bank of Lithuania and Czech National Bank, is "Central bank".
  BaFin, Consob, AMF, ACPR, and CNMV stay "National authority".
  Do not propose a kind for an entity whose review_status is approved or rejected.
  proposed_value is a short kind such as Central bank or National authority.
- merge: two non-rejected entities are the same thing under two names. entity_id is dropped. survivor_entity_id is kept. proposed_value is the dropped name. reason.
  Do not merge a directorate or a qualified name into its parent. European Commission (DG FISMA) is not European Commission. Do not merge a name that only adds words to another name.
  Do not drop an entity whose review_status is approved.
- relation: a draft claim whose relation_label is an example, a deal, or a sentence, not a short verb phrase for the document. claim_id, proposed_value, reason.
  proposed_value is at most 8 words, with no . ! ? ; :, and it does not start with the, a, an, this, that, these, or those.
- empty_field: a draft source. source_id, field_name, proposed_value, reason.
  field_name is publisher, title, jurisdiction, or source_type, and only when that value is null or empty.
  Use only the title and URL in this payload. Do not browse.
- Do not emit match. A near name is recorded by the categorizer, not by this pass.

reason is one short line.`,
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      suggestions: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            job: { type: "string", enum: ["kind", "merge", "relation", "empty_field"] },
            entity_id: { type: "string" },
            survivor_entity_id: { type: "string" },
            claim_id: { type: "string" },
            source_id: { type: "string" },
            field_name: { type: "string", enum: ["", "publisher", "title", "jurisdiction", "source_type"] },
            proposed_value: { type: "string" },
            reason: { type: "string" },
          },
          required: [
            "job",
            "entity_id",
            "survivor_entity_id",
            "claim_id",
            "source_id",
            "field_name",
            "proposed_value",
            "reason",
          ],
        },
      },
    },
    required: ["suggestions"],
  },
  responseShape: {
    suggestions: [
      { job: "kind", entity_id: "uuid", proposed_value: "string", reason: "string" },
      {
        job: "merge",
        entity_id: "uuid",
        survivor_entity_id: "uuid",
        proposed_value: "string",
        reason: "string",
      },
      { job: "relation", claim_id: "uuid", proposed_value: "string", reason: "string" },
      {
        job: "empty_field",
        source_id: "uuid",
        field_name: "publisher | title | jurisdiction | source_type",
        proposed_value: "string",
        reason: "string",
      },
    ],
  },
} as const;
