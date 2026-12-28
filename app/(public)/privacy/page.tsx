import type { Metadata } from "next";
import { messages } from "@/lib/messages";
import { PRIVACY_DESCRIPTION, PRIVACY_TITLE, publicPageMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = publicPageMetadata({
  title: PRIVACY_TITLE,
  description: PRIVACY_DESCRIPTION,
  path: "/privacy",
});

type PrivacyRow = {
  label: string;
  body: string;
  href?: string;
  linkLabel?: string;
};

export default function PrivacyPage() {
  const copy = messages().privacy;
  const rows: PrivacyRow[] = [
    {
      label: copy.controllerTitle,
      body: copy.controllerBody,
      href: copy.controllerLinkHref,
      linkLabel: copy.controllerLinkLabel,
    },
    { label: copy.websiteTitle, body: copy.websiteBody },
    { label: copy.mcpTitle, body: copy.mcpBody },
    { label: copy.submissionsTitle, body: copy.submissionsBody },
    { label: copy.adminTitle, body: copy.adminBody },
    { label: copy.infrastructureTitle, body: copy.infrastructureBody },
    {
      label: copy.rightsTitle,
      body: copy.rightsBody,
      href: copy.rightsLinkHref,
      linkLabel: copy.rightsLinkLabel,
    },
  ];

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
      <section className="border-t-[1.5px] border-[var(--ink)] px-4 py-8 lg:px-8">
        <ul className="max-w-3xl min-w-0 border-t-[1.5px] border-[var(--ink)]">
          {rows.map((row) => (
            <li
              key={row.label}
              className="grid grid-cols-1 gap-1.5 border-b border-[var(--rule-soft)] py-4 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-8"
            >
              <h2 className="min-w-0 font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">
                {row.label}
              </h2>
              <p className="min-w-0 break-words text-sm leading-6 text-[var(--ink-soft)]">
                {row.body}
                {row.href ? (
                  <>
                    {" "}
                    <a href={row.href} className="underline underline-offset-4">
                      {row.linkLabel}
                    </a>
                  </>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
