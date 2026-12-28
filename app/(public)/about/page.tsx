import type { Metadata } from "next";
import { PublicSubmissionDialog } from "@/components/public-submission-dialog";
import { messages } from "@/lib/messages";
import { ABOUT_DESCRIPTION, ABOUT_TITLE, publicPageMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = publicPageMetadata({
  title: ABOUT_TITLE,
  description: ABOUT_DESCRIPTION,
  path: "/about",
});

function TextRows({
  items,
}: {
  items: readonly { label: string; body: string; href?: string; linkLabel?: string }[];
}) {
  return (
    <ul className="mt-6 max-w-3xl border-t-[1.5px] border-[var(--ink)]">
      {items.map((item) => (
        <li
          key={item.label}
          className="grid gap-1 border-b border-[var(--rule-soft)] py-4 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-8"
        >
          <p className="font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">{item.label}</p>
          <p className="text-sm leading-6">
            {item.body}
            {item.href ? (
              <>
                {" "}
                <a href={item.href} className="underline underline-offset-4">
                  {item.linkLabel}
                </a>
              </>
            ) : null}
          </p>
        </li>
      ))}
    </ul>
  );
}

export default function AboutPage() {
  const copy = messages().about;
  const submissions = messages().submissions;
  return (
    <div className="flex w-full min-w-0 flex-col">
      <div className="px-4 py-8 lg:px-8">
        <p className="font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">{copy.kicker}</p>
        <div className="mt-3 grid items-start gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <h1 className="font-display text-[clamp(48px,6vw,96px)] leading-[0.95] text-balance">{copy.heading}</h1>
          <div className="grid max-w-md gap-4 text-sm leading-6 text-[var(--ink-soft)]">
            <p>{copy.whyBody}</p>
            <p>{copy.whoBody}</p>
          </div>
        </div>
      </div>
      <section className="border-t-[1.5px] border-[var(--ink)] px-4 py-8 lg:px-8">
        <h2 className="font-display text-[clamp(32px,3.4vw,48px)] leading-none">{copy.guideTitle}</h2>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-[var(--ink-soft)]">{copy.guideBody}</p>
        <TextRows items={copy.guideItems} />
      </section>
      <section className="border-t-[1.5px] border-[var(--ink)] px-4 py-8 lg:px-8">
        <h2 className="font-display text-[clamp(32px,3.4vw,48px)] leading-none">{copy.contributingTitle}</h2>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-[var(--ink-soft)]">{copy.contributingBody}</p>
        <TextRows items={copy.contributingItems} />
        <div className="mt-6 flex max-w-3xl flex-wrap items-center gap-x-6 gap-y-3">
          <p className="text-sm leading-6 text-[var(--ink-soft)]">{submissions.suggestAbout}</p>
          <PublicSubmissionDialog
            mode={{ kind: "source_suggestion" }}
            className="touch-h inline-flex min-h-10 items-center rounded-full border-[1.5px] border-[var(--ink)] px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {submissions.suggest}
          </PublicSubmissionDialog>
        </div>
      </section>
      <section className="border-t-[1.5px] border-[var(--ink)] px-4 py-8 lg:px-8">
        <h2 className="font-display text-[clamp(32px,3.4vw,48px)] leading-none">{copy.contactTitle}</h2>
        <div className="mt-3 max-w-3xl min-w-0 text-sm leading-6 text-[var(--ink-soft)]">
          <p className="break-words">
            {copy.contactBefore}
            <a href={`mailto:${copy.contactEmail}`} className="underline underline-offset-4">
              {copy.contactEmail}
            </a>
            {copy.contactAfter}
          </p>
          <p className="mt-2">
            <a href="/privacy" className="underline underline-offset-4">
              {copy.contactPrivacy}
            </a>
          </p>
        </div>
      </section>
    </div>
  );
}
