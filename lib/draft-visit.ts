export const APPROVED_NOTICE = "Approved. The claim is confirmed.";

export function confirmedClaimHref(claimId: string): string {
  return `/confirmed/${claimId}`;
}

export function approveRedirect(claimId: string): string {
  return `${confirmedClaimHref(claimId)}?notice=approved`;
}

export function approveGroupNotice(remaining: number): string {
  if (remaining === 1) return "Approved. 1 claim from this source is still open.";
  return `Approved. ${remaining} claims from this source are still open.`;
}

export function approveGroupRedirect(sourceId: string, remaining: number): string {
  return `/drafts?source=${encodeURIComponent(sourceId)}&notice=approved-open&left=${remaining}#group-${sourceId}`;
}

export const ATTACHED_NOTICE =
  "Added as another source. This is the new version of the claim. The draft was removed.";

export function attachRedirect(claimId: string): string {
  return `${confirmedClaimHref(claimId)}?notice=attached`;
}

// An approved claim is no longer a draft. The draft URL should point at the
// confirmed page. Any other closed status keeps the closed-draft error.
export function draftVisit(
  reviewStatus: string,
  claimId: string,
): { confirmedHref: string; error: string } {
  if (reviewStatus === "approved") {
    return { confirmedHref: confirmedClaimHref(claimId), error: "" };
  }
  if (reviewStatus === "draft" || reviewStatus === "needs_review") {
    return { confirmedHref: "", error: "" };
  }
  return { confirmedHref: "", error: "This claim is not an open draft." };
}
