const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type NewVersionCall =
  | { error: string }
  | { rpc: "admin_new_claim_version"; args: { p_claim_id: string } };

export function newVersionCall(claimId: string): NewVersionCall {
  const id = claimId.trim();
  if (!UUID.test(id)) return { error: "This claim was not found." };
  return { rpc: "admin_new_claim_version", args: { p_claim_id: id } };
}

export function newVersionDraftHref(draftId: string): string {
  return `/drafts/${draftId.trim()}`;
}