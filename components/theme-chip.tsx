import { themeGroupColor, themeGroupTag } from "@/lib/home";

export function ThemeChip({
  label,
  groupSlug,
  href,
  title,
  onClick,
  onPress,
  pressed,
  dimmed,
  suffix,
  suffixText,
}: {
  label: string;
  groupSlug: string;
  href?: string;
  title?: string;
  onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  onPress?: () => void;
  pressed?: boolean;
  dimmed?: boolean;
  suffix?: React.ReactNode;
  suffixText?: string;
}) {
  const className = [
    "touch-h inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-full border border-[var(--ink,var(--border))] bg-[var(--surface,var(--card))] px-2.5 text-xs text-[var(--ink,var(--foreground))]",
    dimmed ? "opacity-40" : "",
    onPress ? "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const accessible = suffixText ? `${label} ${suffixText}` : label;
  const hoverTitle = title && title !== label ? `${label} — ${title}` : label;
  const body = (
    <>
      <span className="size-2 shrink-0 rounded-full" style={{ background: themeGroupColor(groupSlug) }} aria-hidden />
      <span className="min-w-0 truncate">{label}</span>
      <span className="shrink-0 font-mono text-[10px] tracking-[0.08em] text-[var(--ink-muted,var(--muted-foreground))] uppercase">
        {themeGroupTag(groupSlug)}
      </span>
      {suffix}
    </>
  );
  if (onPress) {
    return (
      <button type="button" aria-pressed={pressed} aria-label={accessible} title={hoverTitle} onClick={onPress} className={className}>
        {body}
      </button>
    );
  }
  if (!href) {
    return (
      <span className={className} title={hoverTitle} aria-label={accessible}>
        {body}
      </span>
    );
  }
  return (
    <a href={href} aria-label={accessible} title={hoverTitle} onClick={onClick} className={`${className} hover:underline`}>
      {body}
    </a>
  );
}
