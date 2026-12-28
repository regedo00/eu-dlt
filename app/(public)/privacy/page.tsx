import type { Metadata } from "next";
import { messages } from "@/lib/messages";
import { PRIVACY_DESCRIPTION, PRIVACY_TITLE, publicPageMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = publicPageMetadata({
  title: PRIVACY_TITLE,
  description: PRIVACY_DESCRIPTION,
  path: "/privacy",
});

function Section({
  title,
  body,
  href,
  linkLabel,
}: {
  title: string;
  body: string;
  href?: string;
  linkLabel?: string;
}) {
  return (
    <section className="border-t-[1.5px] border-[var(--ink)] px-4 py-8 lg:px-8">
      <h2 className="font-display text-[clamp(32px,3.4vw,48px)] leading-none">{title}</h2>
      <p className="mt-3 max-w-3xl text-sm leading-6 text-[var(--ink-soft)]">
        {body}
        {href ? (
          <>
            {" "}
            <a href={href} className="underline underline-offset-4">
              {linkLabel}
            </a>
          </>
        ) : null}
      </p>
    </section>
  );
}

export default function PrivacyPage() {
  const copy = messages().privacy;
  return (
    <div className="flex w-full min-w-0 flex-col">
      <div className="px-4 py-8 lg:px-8">
        <p className="font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">{copy.kicker}</p>
        <div className="mt-3 grid items-start gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <h1 className="font-display text-[clamp(48px,6vw,96px)] leading-[0.95] text-balance">{copy.heading}</h1>
          <div className="grid max-w-md gap-4 text-sm leading-6 text-[var(--ink-soft)]">
            <p>{copy.intro}</p>
            <p className="font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">{copy.updated}</p>
          </div>
        </div>
      </div>
      <Section
        title={copy.controllerTitle}
        body={copy.controllerBody}
        href={copy.controllerLinkHref}
        linkLabel={copy.controllerLinkLabel}
      />
      <Section title={copy.websiteTitle} body={copy.websiteBody} />
      <Section title={copy.mcpTitle} body={copy.mcpBody} />
      <Section title={copy.submissionsTitle} body={copy.submissionsBody} />
      <Section title={copy.adminTitle} body={copy.adminBody} />
      <Section title={copy.infrastructureTitle} body={copy.infrastructureBody} />
      <Section
        title={copy.rightsTitle}
        body={copy.rightsBody}
        href={copy.rightsLinkHref}
        linkLabel={copy.rightsLinkLabel}
      />
    </div>
  );
}
