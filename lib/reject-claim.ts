const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RejectCall =
  | { error: string }
  | { rpc: "admin_reject_claim"; args: { claim_id: string } };

export function rejectClaimCall(claimId: string): RejectCall {
  const id = claimId.trim();
  if (!UUID.test(id)) return { error: "This claim was not found." };
  return { rpc: "admin_reject_claim", args: { claim_id: id } };
}
