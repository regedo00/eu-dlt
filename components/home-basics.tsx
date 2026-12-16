import { messages } from "@/lib/messages";

export function HomeBasics() {
  const copy = messages().home;
  return (
    <section className="border-t-[1.5px] border-[var(--ink)] px-4 py-8 lg:px-8">
      <p className="font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">{copy.basicsKicker}</p>
      <div className="mt-3 grid items-end gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <h2 className="font-display text-[clamp(38px,4.4vw,68px)] leading-[0.95] text-balance">
          {copy.basicsHeading} <em className="italic">{copy.basicsHeadingEmphasis}</em>
        </h2>
        <p className="max-w-md text-sm leading-6 text-[var(--ink-soft)]">{copy.basicsNote}</p>
      </div>
      <dl className="mt-6 border-t-[1.5px] border-[var(--ink)]">
        {copy.basicsItems.map((item) => (
          <div
            key={item.label}
            className="grid gap-2 border-b border-[var(--rule-soft)] py-4 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:gap-8"
          >
            <dt className="font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">{item.label}</dt>
            <dd className="text-sm leading-6">{item.body}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
