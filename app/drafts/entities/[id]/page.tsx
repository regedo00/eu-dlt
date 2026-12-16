import { EntityDraftForm } from "@/components/entity-draft-form";
import { EntityThemePicker } from "@/components/entity-theme-picker";
import { EntityReviewActions } from "@/components/entity-review-actions";
import { EntityStatusBadge } from "@/components/entity-status-badge";
import { ConsoleFrame } from "@/components/console-frame";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth";
import { formatConsoleDate } from "@/lib/claim-list";
import { confirmedListPath } from "@/lib/confirmed-edit";
import { entityApproveState, isOpenEntity, reviewActorLabel } from "@/lib/entity-review";
import { loadEntityDetail } from "@/lib/load-entities";
import { THEMES_NOT_READY, loadEntityThemeSelection } from "@/lib/load-entity-themes";
import { createSecretClient } from "@/lib/supabase/secret";

const notices: Record<string, { tone: "ok" | "error"; text: string }> = {
  approved: { tone: "ok", text: "The entity was approved." },
  rejected: { tone: "ok", text: "The entity was rejected." },
  failed: { tone: "error", text: "The entity was not changed." },
};

function one(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value ?? "").trim();
}

function changedFields(changes: Record<string, { old?: string | null; new?: string | null }>): string {
  return Object.entries(changes)
    .map(([field, value]) => `${field}: ${value.old ?? "—"} → ${value.new ?? "—"}`)
    .join("; ");
}

async function actorEmails(ids: string[]): Promise<Map<string, string>> {
  const emails = new Map<string, string>();
  if (ids.length === 0) return emails;
  try {
    const secret = createSecretClient();
    const { data } = await secret.auth.admin.listUsers({ perPage: 200 });
    for (const user of data?.users ?? []) {
      if (user.email && ids.includes(user.id)) emails.set(user.id, user.email);
    }
  } catch {
    // No service key in this environment. The log still shows migration, ingest, or the id.
  }
  return emails;
}

export default async function EntityDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const { role } = await requireAdmin();
  const { id } = await params;
  const query = await searchParams;
  const notice = notices[one(query.notice)];
  const detail = await loadEntityDetail(id);
  const themes = detail.row ? await loadEntityThemeSelection(detail.row.id) : null;
  const emails = detail.row
    ? await actorEmails(detail.row.log.map((entry) => entry.actor).filter((actor): actor is string => Boolean(actor)))
    : new Map<string, string>();
  const row = detail.row;
  const open = row ? isOpenEntity(row.reviewStatus) : false;
  const approve = row && open
    ? entityApproveState({
        name: row.name,
        kind: row.kind,
        jurisdiction: row.jurisdiction,
        description: row.description,
      })
    : null;
  return (
    <ConsoleFrame role={role}>
      <div>
        <Button nativeButton={false} variant="link" className="h-auto px-0" render={<a href="/drafts/entities" />}>
          Entities
        </Button>
      </div>
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      {!row ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Entity</h1>
          <Notice tone="error">{detail.error}</Notice>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-balance break-words">{row.name}</h1>
            <EntityStatusBadge status={row.reviewStatus} />
          </div>
          {open ? (
            <EntityDraftForm
              id={row.id}
              name={row.name}
              kind={row.kind}
              jurisdiction={row.jurisdiction}
              description={row.description}
              shortId={row.shortId}
            />
          ) : (
            <div className="grid gap-2 text-sm">
              <p>{[row.shortId, row.kind, row.jurisdiction].filter((part) => part !== "").join(" · ")}</p>
              <p className="break-words">{row.description === "" ? "Missing" : row.description}</p>
              {row.reviewStatus === "approved" ? (
                <p>
                  <a className="underline-offset-4 hover:underline" href={confirmedListPath("entities")}>
                    Edit from Confirmed → Entities
                  </a>
                </p>
              ) : null}
            </div>
          )}
          <section id="themes" className="grid gap-2">
            <h2 className="text-base font-semibold">Themes</h2>
            {!themes || themes.unavailable ? (
              <p className="text-sm text-muted-foreground">{THEMES_NOT_READY}</p>
            ) : themes.error ? (
              <Notice tone="error">{themes.error}</Notice>
            ) : row.reviewStatus === "rejected" ? (
              themes.slugs.length === 0 ? (
                <p className="text-sm text-muted-foreground">None.</p>
              ) : (
                <ul className="flex flex-wrap gap-1.5">
                  {themes.catalog
                    .filter((theme) => themes.slugs.includes(theme.slug))
                    .map((theme) => (
                      <li
                        key={theme.slug}
                        className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-xs"
                      >
                        {theme.label}
                        {theme.active ? "" : " (turned off)"}
                      </li>
                    ))}
                </ul>
              )
            ) : (
              <EntityThemePicker entityId={row.id} catalog={themes.catalog} selected={themes.slugs} />
            )}
          </section>
          <section className="grid gap-2">
            <h2 className="text-base font-semibold">Aliases</h2>
            {row.aliases.length === 0 ? (
              <p className="text-sm text-muted-foreground">None.</p>
            ) : (
              <ul className="grid gap-1 text-sm">
                {row.aliases.map((alias) => (
                  <li key={alias} className="break-words">
                    {alias}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="grid gap-2">
            <h2 className="text-base font-semibold">Claims</h2>
            {row.claims.length === 0 ? (
              <p className="text-sm text-muted-foreground">None.</p>
            ) : (
              <ul className="grid gap-1 text-sm">
                {row.claims.map((claim) => {
                  const href =
                    claim.reviewStatus === "approved" ? `/confirmed/${claim.id}` : `/drafts/${claim.id}`;
                  return (
                    <li key={claim.id}>
                      <a className="underline-offset-4 hover:underline" href={href}>
                        {claim.relation || "claim"} · {claim.otherName || "the other entity"}
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          {row && open && approve ? (
            <EntityReviewActions
              id={row.id}
              name={row.name}
              approveReason={approve.reason}
              rejectBlocked={row.approvedClaimCount > 0}
            />
          ) : null}
          <section className="grid gap-2">
            <h2 className="text-base font-semibold">History</h2>
            {row.log.length === 0 ? (
              <p className="text-sm text-muted-foreground">None.</p>
            ) : (
              <ul className="grid gap-3">
                {row.log.map((entry) => (
                  <li key={entry.id} className="grid gap-1 text-sm">
                    <p>
                      {formatConsoleDate(entry.at)} · {entry.action} ·{" "}
                      {reviewActorLabel(entry.actor, entry.actorRole, entry.actor ? emails.get(entry.actor) ?? null : null)}
                    </p>
                    {changedFields(entry.changes) ? (
                      <p className="break-words text-muted-foreground">{changedFields(entry.changes)}</p>
                    ) : null}
                    {entry.note ? <p className="break-words">{entry.note}</p> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </ConsoleFrame>
  );
}
