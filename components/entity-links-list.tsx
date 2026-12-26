"use client";

import { useEffect, useRef, useState } from "react";
import { FlagClaim } from "@/components/public-submission-dialog";
import { useMessages } from "@/components/messages-provider";
import { fill } from "@/lib/messages";

export type EntityLinkItem = {
  id: string;
  dateRaw: string;
  dateLabel: string;
  year: string;
  direction: "out" | "in" | null;
  other: { id: string; name: string } | null;
  relation: string;
  legalState: string;
  stateLabel: string;
  body: string;
  sources: { id: string; href: string | null; label: string }[];
};

const STATE_ORDER = ["proposal", "adopted", "in_force", "applicable", "guidance", "repealed"];

function arrange(items: EntityLinkItem[], oldest: boolean): EntityLinkItem[] {
  const dated = items.filter((item) => item.dateRaw !== "");
  const undated = items.filter((item) => item.dateRaw === "");
  return [...(oldest ? dated : [...dated].reverse()), ...undated];
}

function byYear(items: EntityLinkItem[]): { year: string; items: EntityLinkItem[] }[] {
  const groups: { year: string; items: EntityLinkItem[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.year === item.year) last.items.push(item);
    else groups.push({ year: item.year, items: [item] });
  }
  return groups;
}

export function EntityLinksList({
  links,
  notes,
  total,
  notesLabel,
}: {
  links: EntityLinkItem[];
  notes: EntityLinkItem[];
  total: number;
  notesLabel: string;
}) {
  const copy = useMessages().entity;
  const [state, setState] = useState("all");
  const [oldest, setOldest] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [announce, setAnnounce] = useState("");
  const first = useRef(true);
  const focusId = useRef<string | null>(null);
  const present = new Set(links.map((link) => link.legalState).filter((value) => value !== ""));
  const filters = STATE_ORDER.filter((value) => present.has(value)).map((value) => ({
    value,
    label: links.find((link) => link.legalState === value)?.stateLabel ?? value,
  }));
  const filtered = arrange(
    links.filter((link) => state === "all" || link.legalState === state),
    oldest,
  );
  const visible = expanded ? filtered : filtered.slice(0, 8);
  const remaining = filtered.length - visible.length;
  function choose(next: string) {
    setState(next);
    setExpanded(false);
  }

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setAnnounce(`${filtered.length} ${copy.summaryLinks}`);
  }, [state, oldest, filtered.length, copy.summaryLinks]);

  useEffect(() => {
    const id = focusId.current;
    if (!id) return;
    focusId.current = null;
    document.getElementById(`entity-link-${id}`)?.focus();
  }, [expanded, visible.length]);

  return (
    <section className="min-w-0 border-t-[1.5px] border-[var(--ink)] pt-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2
          className="font-display text-[clamp(32px,3vw,44px)] leading-none"
          aria-label={fill(copy.linksCount, { count: total })}
        >
          <span aria-hidden>
            Links <span className="font-sans text-[22px] font-normal text-[var(--ink-muted)]">{total}</span>
          </span>
        </h2>
        {links.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter links by legal state">
            <FilterButton pressed={state === "all"} onClick={() => choose("all")}>
              {copy.filterAll}
            </FilterButton>
            {filters.map((filter) => (
              <FilterButton key={filter.value} pressed={state === filter.value} onClick={() => choose(filter.value)}>
                {filter.label}
              </FilterButton>
            ))}
          </div>
        ) : null}
      </div>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      {links.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--ink-muted)]">{copy.noLink}</p>
      ) : (
        <>
          <p className="mt-3 font-mono text-[11px] tracking-[0.06em] text-[var(--ink-muted)] uppercase">
            {oldest ? null : (
              <>
                {copy.newestFirst}
                <span aria-hidden> · </span>
              </>
            )}
            <button
              type="button"
              className="underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onClick={() => setOldest((current) => !current)}
            >
              {oldest ? copy.showNewest : copy.showOldest}
            </button>
          </p>
          <LinkGroups items={visible} />
          {remaining > 0 ? (
            <p className="mt-4 text-center">
              <button
                type="button"
                className="inline-flex min-h-12 items-center rounded-full border-[1.5px] border-[var(--ink)] px-5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                onClick={() => {
                  focusId.current = filtered[8]?.id ?? null;
                  setExpanded(true);
                }}
              >
                {fill(copy.showMore, { count: remaining })}
              </button>
            </p>
          ) : null}
        </>
      )}
      {notes.length > 0 ? (
        <div className="mt-8">
          <h2 className="font-display text-[clamp(32px,3vw,44px)] leading-none" aria-label={notesLabel}>
            <span aria-hidden>
              Notes <span className="font-sans text-[22px] font-normal text-[var(--ink-muted)]">{notes.length}</span>
            </span>
          </h2>
          <LinkGroups items={arrange(notes, false)} />
        </div>
      ) : null}
    </section>
  );
}

function FilterButton({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={
        pressed
          ? "inline-flex min-h-8 items-center rounded-full bg-[var(--ink)] px-3 text-xs text-[var(--paper)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          : "inline-flex min-h-8 items-center rounded-full border border-[var(--ink)] px-3 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      }
    >
      {children}
    </button>
  );
}

function LinkGroups({ items }: { items: EntityLinkItem[] }) {
  return (
    <div className="mt-4">
      {byYear(items).map((group) => (
        <section key={group.year}>
          <h3 className="mt-4 font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">{group.year}</h3>
          <ul>
            {group.items.map((item) => (
              <LinkRow key={item.id} item={item} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function LinkRow({ item }: { item: EntityLinkItem }) {
  const showBody = item.body.trim() !== "" && item.body.trim() !== item.relation.trim();
  return (
    <li
      id={`entity-link-${item.id}`}
      tabIndex={-1}
      className="grid gap-1 border-t border-[var(--rule-soft)] py-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:grid-cols-[9.25rem_minmax(0,1fr)] lg:gap-3"
    >
      <p className="font-mono text-xs whitespace-nowrap text-[var(--ink-muted)] tabular-nums">{item.dateLabel}</p>
      <div className="min-w-0">
        <p className="break-words">
          {item.direction ? (
            <span className="text-[var(--ink-muted)]">{item.direction === "out" ? "→ " : "← "}</span>
          ) : null}
          {item.other ? (
            <a href={`/entity/${item.other.id}`} className="font-medium underline-offset-4 hover:underline">
              {item.other.name}
            </a>
          ) : null}
          {item.relation !== "" ? <span> {item.relation}</span> : null}
          {item.stateLabel !== "" ? (
            <span className="ml-2 inline-flex items-center rounded-full bg-[var(--surface,var(--muted))] px-2 py-0.5 text-xs text-[var(--ink-muted)]">
              {item.stateLabel}
            </span>
          ) : null}
        </p>
        {showBody ? <p className="mt-1 leading-6 break-words">{item.body}</p> : null}
        <p className="mt-2 flex flex-wrap items-center gap-1">
          {item.sources.map((source) =>
            source.href ? (
              <a
                key={source.id}
                href={source.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex max-w-full min-w-0 items-center truncate rounded border border-[var(--ink)] px-1.5 font-mono text-[11px] hover:underline"
              >
                {source.label}
              </a>
            ) : (
              <span
                key={source.id}
                className="inline-flex max-w-full min-w-0 items-center truncate rounded border border-[var(--ink)] px-1.5 font-mono text-[11px]"
              >
                {source.label}
              </span>
            ),
          )}
          <FlagClaim claimId={item.id} claimText={item.body.trim() || item.relation} className="ml-1" />
        </p>
      </div>
    </li>
  );
}

export function EntitySources({
  count,
  empty,
  children,
}: {
  count: number;
  empty: boolean;
  children?: React.ReactNode;
}) {
  const copy = useMessages().entity;
  const [open, setOpen] = useState(false);
  return (
    <section className="mt-8 min-w-0 border-t-[1.5px] border-[var(--ink)] pt-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-display text-[clamp(32px,3vw,44px)] leading-none">Sources</h2>
        {empty ? (
          <p className="text-sm text-[var(--ink-muted)]">{copy.noSources}</p>
        ) : (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((current) => !current)}
            className="font-mono text-xs tracking-[0.04em] text-[var(--ink-muted)] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {fill(copy.sourcesDocs, { count })}
            <span aria-hidden> · </span>
            {copy.showAll}
          </button>
        )}
      </div>
      {open ? <div className="mt-3">{children}</div> : null}
    </section>
  );
}
