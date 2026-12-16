import { entityApprovalProblems, isOpenEntity } from "./entity-review";
import { entityQueueHref, parseEntityQueueFilter, type EntityQueueFilter } from "./entity-queue";
import { loadThemeLabels } from "./load-entity-themes";
import { createClient } from "./supabase/server";

export { entityQueueHref, parseEntityQueueFilter, type EntityQueueFilter };

export type EntityQueueRow = {
  id: string;
  name: string;
  aliases: string[];
  shortId: string;
  kind: string;
  jurisdiction: string;
  description: string;
  reviewStatus: string;
  createdAt: string;
  approvedClaims: number;
  draftClaims: number;
  problem: string | null;
  themes: string[];
};

export type EntityClaimLink = {
  id: string;
  reviewStatus: string;
  relation: string;
  otherName: string;
};

export type EntityLogRow = {
  id: number;
  action: string;
  changes: Record<string, { old?: string | null; new?: string | null }>;
  actor: string | null;
  actorRole: string | null;
  note: string;
  at: string;
};

export type EntityDetail = {
  id: string;
  name: string;
  kind: string;
  jurisdiction: string;
  description: string;
  shortId: string;
  reviewStatus: string;
  aliases: string[];
  claims: EntityClaimLink[];
  log: EntityLogRow[];
  approvedClaimCount: number;
};

function queueFilter(value: string): EntityQueueFilter {
  return parseEntityQueueFilter(value);
}

export async function countEntitiesToReview(): Promise<number> {
  const supabase = await createClient();
  if (!supabase) return 0;
  const { count, error } = await supabase
    .from("entities")
    .select("id", { count: "exact", head: true })
    .in("review_status", ["draft", "needs_review"]);
  if (error || count == null) return 0;
  return count;
}

export async function loadEntityQueue(filterValue: string): Promise<{
  rows: EntityQueueRow[];
  error: string;
  filter: EntityQueueFilter;
  themesUnavailable: boolean;
}> {
  const filter = queueFilter(filterValue);
  const supabase = await createClient();
  if (!supabase) return { rows: [], error: "The server is not configured.", filter, themesUnavailable: false };
  const statuses =
    filter === "untagged" || filter === "review"
      ? filter === "untagged"
        ? ["draft", "needs_review", "approved", "rejected"]
        : ["draft", "needs_review"]
      : [filter];
  const { data, error } = await supabase
    .from("entities")
    .select("id, name, short_id, kind, jurisdiction, description, review_status, created_at")
    .in("review_status", statuses)
    .order("created_at", { ascending: false });
  if (error) return { rows: [], error: "The entity list could not be loaded.", filter, themesUnavailable: false };
  const entities = data ?? [];
  const ids = entities.map((row) => row.id);
  const aliases = new Map<string, string[]>();
  const approved = new Map<string, number>();
  const drafts = new Map<string, number>();
  if (ids.length > 0) {
    const { data: aliasRows } = await supabase
      .from("entity_aliases")
      .select("entity_id, alias")
      .in("entity_id", ids);
    for (const alias of aliasRows ?? []) {
      const list = aliases.get(alias.entity_id) ?? [];
      list.push(alias.alias ?? "");
      aliases.set(alias.entity_id, list);
    }
    const { data: claims } = await supabase
      .from("claims")
      .select("from_entity_id, to_entity_id, review_status")
      .or(`from_entity_id.in.(${ids.join(",")}),to_entity_id.in.(${ids.join(",")})`);
    for (const claim of claims ?? []) {
      const ends = [claim.from_entity_id, claim.to_entity_id];
      const seen = new Set<string>();
      for (const id of ends) {
        if (!id || !ids.includes(id) || seen.has(id)) continue;
        seen.add(id);
        const bag = claim.review_status === "approved" ? approved : isOpenEntity(claim.review_status) ? drafts : null;
        if (!bag) continue;
        bag.set(id, (bag.get(id) ?? 0) + 1);
      }
    }
  }
  const themeLabels = await loadThemeLabels(ids);
  const rows = entities.map((row) => {
      const description = row.description ?? "";
      const jurisdiction = row.jurisdiction ?? "";
      const kind = row.kind ?? "";
      const name = row.name ?? "";
      return {
        id: row.id,
        name,
        aliases: (aliases.get(row.id) ?? []).filter((alias) => alias !== ""),
        shortId: row.short_id ?? "",
        kind,
        jurisdiction,
        description,
        reviewStatus: row.review_status ?? "",
        createdAt: row.created_at ?? "",
        approvedClaims: approved.get(row.id) ?? 0,
        draftClaims: drafts.get(row.id) ?? 0,
        problem: isOpenEntity(row.review_status ?? "")
          ? entityApprovalProblems({ name, kind, jurisdiction, description })
          : null,
        themes: themeLabels.labels.get(row.id) ?? [],
      };
    });
  return {
    filter,
    error: "",
    themesUnavailable: themeLabels.unavailable,
    rows: filter === "untagged" && !themeLabels.unavailable ? rows.filter((row) => row.themes.length === 0) : rows,
  };
}

export async function loadEntityDetail(id: string): Promise<{ row: EntityDetail | null; error: string }> {
  const supabase = await createClient();
  if (!supabase) return { row: null, error: "The server is not configured." };
  const { data, error } = await supabase
    .from("entities")
    .select("id, name, kind, jurisdiction, description, short_id, review_status")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return { row: null, error: "The entity was not found." };

  const { data: aliasRows } = await supabase
    .from("entity_aliases")
    .select("alias")
    .eq("entity_id", id);
  const { data: claimRows } = await supabase
    .from("claims")
    .select("id, review_status, relation_label, from_entity_id, to_entity_id, from_entity:entities!claims_from_entity_id_fkey(name), to_entity:entities!claims_to_entity_id_fkey(name)")
    .or(`from_entity_id.eq.${id},to_entity_id.eq.${id}`)
    .order("created_at", { ascending: false });
  const { data: logRows } = await supabase
    .from("entity_review_log")
    .select("id, action, changes, actor, actor_role, note, at")
    .eq("entity_id", id)
    .order("at", { ascending: false });

  const claims: EntityClaimLink[] = (claimRows ?? []).map((claim) => {
    const from = Array.isArray(claim.from_entity) ? claim.from_entity[0] : claim.from_entity;
    const to = Array.isArray(claim.to_entity) ? claim.to_entity[0] : claim.to_entity;
    const other = claim.from_entity_id === id ? to?.name : from?.name;
    return {
      id: claim.id,
      reviewStatus: claim.review_status ?? "",
      relation: claim.relation_label ?? "",
      otherName: other ?? "",
    };
  });

  return {
    error: "",
    row: {
      id: data.id,
      name: data.name ?? "",
      kind: data.kind ?? "",
      jurisdiction: data.jurisdiction ?? "",
      description: data.description ?? "",
      shortId: data.short_id ?? "",
      reviewStatus: data.review_status ?? "",
      aliases: (aliasRows ?? []).map((alias) => alias.alias ?? "").filter((alias) => alias !== ""),
      claims,
      approvedClaimCount: claims.filter((claim) => claim.reviewStatus === "approved").length,
      log: (logRows ?? []).map((entry) => ({
        id: entry.id,
        action: entry.action ?? "",
        changes: (entry.changes ?? {}) as EntityLogRow["changes"],
        actor: entry.actor,
        actorRole: entry.actor_role,
        note: entry.note ?? "",
        at: entry.at ?? "",
      })),
    },
  };
}
