"use client";

import { useId, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { TIMELINE_GRID } from "@/components/timeline-grid";
import { useMessages } from "@/components/messages-provider";
import { cn } from "@/lib/utils";

export function TimelineRowToggle({
  headlineId,
  summary,
  panel,
}: {
  headlineId: string;
  summary: React.ReactNode;
  panel: React.ReactNode;
}) {
  const copy = useMessages().timeline;
  const [open, setOpen] = useState(false);
  const panelId = useId();
  function toggle() {
    setOpen((current) => !current);
  }
  return (
    <li data-open={open} className="group border-b border-[var(--rule-soft,var(--border))] last:border-b-0">
      <div
        className={cn(
          "grid cursor-pointer grid-cols-[minmax(0,1fr)_2rem] items-start gap-x-2 py-2 lg:items-center",
          TIMELINE_GRID,
        )}
        onClick={toggle}
      >
        {summary}
        <button
          type="button"
          className="col-start-2 row-span-2 row-start-1 inline-flex size-8 items-center justify-center justify-self-end focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:col-start-6 lg:row-span-1"
          aria-expanded={open}
          aria-controls={panelId}
          aria-describedby={headlineId}
          onClick={(event) => {
            event.stopPropagation();
            toggle();
          }}
        >
          {open ? <Minus className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />}
          <span className="sr-only">{open ? copy.closeRow : copy.openRow}</span>
        </button>
      </div>
      {open ? (
        <div id={panelId} className="grid gap-3 pb-3 text-sm leading-6 lg:pl-[calc(9.25rem+0.75rem)]">
          {panel}
        </div>
      ) : null}
    </li>
  );
}
