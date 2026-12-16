"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMessages } from "@/components/messages-provider";
import { TimelineYearGroups } from "@/components/timeline-table";
import { fill } from "@/lib/messages";
import { Button } from "@/components/ui/button";
import type { TimelineRow } from "@/lib/timeline-rows";

type PageResponse = {
  rows: TimelineRow[];
  total: number;
  offset: number;
  nextOffset: number;
  hasMore: boolean;
};

export function TimelineLoadMore({
  initialRows,
  initialOffset,
  total,
  theme,
  entityId,
  pageSize,
}: {
  initialRows: TimelineRow[];
  initialOffset: number;
  total: number;
  theme: string;
  entityId: string | null;
  pageSize: number;
}) {
  const [rows, setRows] = useState<TimelineRow[]>([]);
  const [offset, setOffset] = useState(initialOffset);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const copy = useMessages().timeline;
  const hasMore = offset < total;

  const fetchPage = useCallback(async () => {
    if (loading || !hasMore) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        offset: String(offset),
        limit: String(pageSize),
      });
      if (theme !== "") params.set("theme", theme);
      if (entityId) params.set("entity", entityId);
      const response = await fetch(`/api/timeline/claims?${params.toString()}`);
      if (!response.ok) throw new Error(copy.loadError);
      const data = (await response.json()) as PageResponse;
      setRows((current) => [...current, ...data.rows]);
      setOffset(data.nextOffset);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [copy.loadError, entityId, hasMore, loading, offset, pageSize, theme]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void fetchPage();
      },
      { rootMargin: "240px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [fetchPage, hasMore]);

  return (
    <div className="min-w-0">
      <TimelineYearGroups rows={[...initialRows, ...rows]} />
      {error ? <p className="mt-2 text-sm text-destructive">{error}</p> : null}
      {hasMore ? (
        <div className="mt-4 flex flex-col items-center gap-2">
          <div ref={sentinelRef} className="h-px w-full" aria-hidden />
          <Button type="button" variant="outline" className="min-h-12 rounded-full" disabled={loading} onClick={() => void fetchPage()}>
            {loading ? copy.loading : fill(copy.loadMore, { remaining: total - offset })}
          </Button>
        </div>
      ) : null}
    </div>
  );
}