import { messages } from "@/lib/messages";

export function ContourArt() {
  const copy = messages();
  return (
    <figure aria-hidden className="relative hidden h-[460px] overflow-hidden border-l-0 border-[var(--ink)] md:block lg:h-auto lg:border-l-[1.5px]">
      <svg viewBox="0 0 420 640" className="h-full w-full" preserveAspectRatio="xMidYMid slice">
        <rect width="420" height="640" fill="var(--paper)" />
        {Array.from({ length: 18 }, (_, index) => {
          const y = 36 + index * 34;
          const amp = 8 + (index % 4) * 3;
          return (
            <path
              key={y}
              d={`M0 ${y} C 70 ${y - amp}, 140 ${y + amp}, 210 ${y} S 350 ${y - amp}, 420 ${y}`}
              fill="none"
              stroke="var(--ink)"
              strokeWidth="1.2"
              opacity={0.55}
            />
          );
        })}
      </svg>
      {[
        { label: "DLT Pilot Regime", color: "var(--c-reg)", top: "20%", left: "18%" },
        { label: "ECB / Eurosystem", color: "var(--c-cb)", top: "12%", left: "52%" },
        { label: "Pontes", color: "var(--c-proj)", top: "36%", left: "58%" },
        { label: "European Commission", color: "var(--c-eu)", top: "50%", left: "8%" },
        { label: "ESMA", color: "var(--c-eu)", top: "64%", left: "40%" },
        { label: "Consob (IT)", color: "var(--c-nca)", top: "76%", left: "62%" },
      ].map((mark) => (
        <span key={mark.label} className="absolute flex items-center gap-1.5" style={{ top: mark.top, left: mark.left }}>
          <span className="size-3 shrink-0 rounded-full" style={{ background: mark.color }} />
          <span className="border border-[var(--ink)] bg-[var(--paper)] px-1.5 py-0.5 font-mono text-[10px] tracking-[0.04em] whitespace-nowrap">
            {mark.label}
          </span>
        </span>
      ))}
      <figcaption className="absolute right-3 bottom-3 border border-[var(--ink)] bg-[var(--paper)] px-2 py-1 font-mono text-[10px] tracking-[0.08em] uppercase">
        {copy.home.figureCaption}
      </figcaption>
    </figure>
  );
}
