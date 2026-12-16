import { startNewVersion } from "@/app/confirmed/actions";
import { Button } from "@/components/ui/button";

export function NewVersionButton({
  claimId,
  openVersion,
}: {
  claimId: string;
  openVersion: { claimId: string; version: number } | null;
}) {
  if (openVersion) {
    return (
      <div className="grid gap-2">
        <Button
          nativeButton={false}
          variant="outline"
          className="w-fit"
          render={<a href={`/drafts/${openVersion.claimId}`} />}
        >
          Open draft version {openVersion.version}
        </Button>
        <p className="text-sm leading-6 text-muted-foreground">
          Starts a draft copy of this claim to edit. The confirmed text stays public until you approve
          the draft.
        </p>
      </div>
    );
  }
  return (
    <div className="grid gap-2">
      <form action={startNewVersion}>
        <input type="hidden" name="claim_id" value={claimId} />
        <Button type="submit" variant="outline" className="w-fit">
          New version
        </Button>
      </form>
      <p className="text-sm leading-6 text-muted-foreground">
        Starts a draft copy of this claim to edit. The confirmed text stays public until you approve the
        draft.
      </p>
    </div>
  );
}