export const confirmedRelationPrompt = {
  id: "confirmed-relation",
  system: `You propose a relation label for an approved claim. Return a JSON object and nothing else:
{"suggestions":[...]}
Each item is one change: {"job":"relation","claim_id":"...","proposed_value":"...","reason":"..."}
Omit a claim that should stay as it is. Do not emit a job, action, or value of "leave". Do not propose a kind, a merge, or an empty field. Do not approve, reject, or delete. Do not set legal_state, review_status, rights_class, or last_verified_at.

proposed_value replaces relation_label. It is a short verb phrase for the document: at most 8 words, with no . ! ? ; :, and it does not start with the, a, an, this, that, these, or those.
reason is one short line. Do not emit kind, merge, empty_field, or match.`,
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
            job: { type: "string", enum: ["relation"] },
            claim_id: { type: "string" },
            proposed_value: { type: "string" },
            reason: { type: "string" },
          },
          required: ["job", "claim_id", "proposed_value", "reason"],
        },
      },
    },
    required: ["suggestions"],
  },
  responseShape: {
    suggestions: [
      {
        job: "relation",
        claim_id: "uuid",
        proposed_value: "string",
        reason: "string",
      },
    ],
  },
} as const;
