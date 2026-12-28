import { PublicSubmissionDialog } from "@/components/public-submission-dialog";
import { messages } from "@/lib/messages";
import { REPO_URL } from "@/lib/site";

export function SiteFooter() {
  const copy = messages();
  return (
    <footer className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 border-t-[1.5px] border-[var(--ink,var(--border))] px-4 py-3 text-sm text-[var(--ink-soft,var(--foreground))]">
      <span className="font-semibold tracking-tight">{copy.brand}</span>
      <span className="inline-flex items-center border-[1.5px] border-[var(--ink,var(--border))] px-2 py-1 font-mono text-[11px] tracking-[0.08em] uppercase">
        {copy.footer.legal}
      </span>
      <nav aria-label={copy.nav.footer} className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1">
        <a href="/mcp" className="underline-offset-4 hover:underline">
          {copy.nav.mcp}
        </a>
        <a href="/timeline" className="underline-offset-4 hover:underline">
          {copy.nav.timeline}
        </a>
        <a href="/map" className="underline-offset-4 hover:underline">
          {copy.nav.map}
        </a>
        <a href="/about" className="underline-offset-4 hover:underline">
          {copy.nav.about}
        </a>
        <a href="/privacy" className="underline-offset-4 hover:underline">
          {copy.nav.privacy}
        </a>
        <PublicSubmissionDialog
          mode={{ kind: "source_suggestion" }}
          className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {copy.submissions.suggest}
        </PublicSubmissionDialog>
        <a
          href={REPO_URL}
          className="underline-offset-4 hover:underline"
        >
          {copy.nav.github}
        </a>
        <a href="/login" className="underline-offset-4 hover:underline">
          {copy.nav.signIn}
        </a>
      </nav>
    </footer>
  );
}
