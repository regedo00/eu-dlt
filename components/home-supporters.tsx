import { messages } from "@/lib/messages";
import { supportersByTier, type Supporter } from "@/lib/supporters";

function LogoLink({ item, sponsored }: { item: Supporter; sponsored?: boolean }) {
  return (
    <a
      href={item.url}
      target="_blank"
      rel={sponsored ? "sponsored noopener noreferrer" : "noopener noreferrer"}
      className="flex h-12 items-center"
    >
      <img src={item.logo} alt={item.alt} className="max-h-8 w-auto max-w-full object-contain" />
    </a>
  );
}

function LogoRow({
  title,
  items,
  sponsored,
}: {
  title: string;
  items: Supporter[];
  sponsored?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mt-6">
      <p className="font-mono text-[11px] tracking-[0.08em] text-[var(--ink-muted)] uppercase">{title}</p>
      <ul className="mt-3 grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-3 lg:grid-cols-5">
        {items.map((item) => (
          <li key={item.name}>
            <LogoLink item={item} sponsored={sponsored} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function HomeSupporters() {
  const copy = messages().home;
  return (
    <section id="supporters" className="scroll-mt-4 border-t-[1.5px] border-[var(--ink)] px-4 py-10 lg:px-8">
      <p className="font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">{copy.supportersKicker}</p>
      <div className="mt-3 grid items-end gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <h2 className="font-display text-[clamp(38px,4.4vw,68px)] leading-[0.95] text-balance">
          {copy.supportersHeading}
        </h2>
        <p className="max-w-md text-sm leading-6 text-[var(--ink-soft)]">{copy.supportersBody}</p>
      </div>
      <LogoRow title={copy.mainSupporter} items={supportersByTier("main")} />
      <LogoRow title={copy.partners} items={supportersByTier("partner")} sponsored />
      <LogoRow title={copy.supporters} items={supportersByTier("supporter")} sponsored />
    </section>
  );
}
