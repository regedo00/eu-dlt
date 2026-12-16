import { ConfirmedClaim } from "@/components/confirmed-claim";
import { ConsoleFrame } from "@/components/console-frame";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth";
import { claimHeadline } from "@/lib/claim-headline";
import { APPROVED_NOTICE, ATTACHED_NOTICE, confirmedClaimHref } from "@/lib/draft-visit";
import { loadConfirmedClaim } from "@/lib/load-claims";

export default async function ConfirmedClaimPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const { role } = await requireAdmin();
  const { id } = await params;
  const noticeKey = (await searchParams).notice;
  const notice = (Array.isArray(noticeKey) ? noticeKey[0] : noticeKey ?? "").trim();
  const claim = await loadConfirmedClaim(id);
  return (
    <ConsoleFrame role={role} wide>
      <div>
        <Button
          nativeButton={false}
          variant="link"
          className="h-auto px-0"
          render={<a href="/confirmed" />}
        >
          Confirmed
        </Button>
      </div>
      {claim.row ? (
        <>
          {notice === "approved" ? <Notice tone="ok">{APPROVED_NOTICE}</Notice> : null}
          {notice === "attached" ? <Notice tone="ok">{ATTACHED_NOTICE}</Notice> : null}
          {notice === "new-version-failed" ? (
            <Notice tone="error">
              A new version could not be started. It may already be open, or this is not the current
              version. Reload the claim.
            </Notice>
          ) : null}
          {claim.replacedBy ? (
            <p className="text-sm leading-6 text-muted-foreground">
              This is version {claim.row.version}, kept as history.{" "}
              <a
                className="text-primary underline-offset-4 hover:underline"
                href={confirmedClaimHref(claim.replacedBy.claimId)}
              >
                Replaced by version {claim.replacedBy.version}
              </a>
              .
            </p>
          ) : null}
          <h1 className="text-2xl font-semibold tracking-tight text-balance break-words">
            {claimHeadline(claim.row.fromName, claim.row.relation, claim.row.toName)}
          </h1>
          <ConfirmedClaim row={claim.row} replacedBy={claim.replacedBy} openVersion={claim.openVersion} />
        </>
      ) : (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Confirmed claim</h1>
          <Notice tone="error">{claim.error}</Notice>
        </>
      )}
    </ConsoleFrame>
  );
}
