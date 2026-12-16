"use client";

import { useActionState, useRef, useState } from "react";
import { attachDraftToClaim, updateDraft, type ActionState } from "@/app/drafts/actions";
import { FormField } from "@/components/form-field";
import { NamedSelect } from "@/components/named-select";
import { Notice } from "@/components/notice";
import { Readout } from "@/components/readout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EntityStatusBadge } from "@/components/entity-status-badge";
import { approvedClaimDate, DATE_SHAPE_ERROR, isSourceOpen } from "@/lib/approval";
import {
  ALSO_APPROVE_ENTITIES,
  ALSO_APPROVE_ENTITIES_HELP,
  entityApprovalProblems,
  isOpenEntity,
} from "@/lib/entity-review";
import { claimHeadline } from "@/lib/claim-headline";
import type { ClaimSourceRow } from "@/lib/claim-rows";
import { legalStateLabel, legalStateOptions, rightsClassOptions } from "@/lib/console-labels";
import type { DraftRow } from "@/lib/load-drafts";
import { linkDate } from "@/lib/timeline-date";

const start: ActionState = { error: "", ok: false };

type SourceFields = {
  rightsClass: string;
  contentHash: string;
  publicationDate: string;
  locator: string;
};

function SourceBlock({
  source,
  label,
  fields,
  pending,
  onChange,
}: {
  source: ClaimSourceRow;
  label: string;
  fields: SourceFields;
  pending: boolean;
  onChange: (patch: Partial<SourceFields>) => void;
}) {
  const open = isSourceOpen(source.reviewStatus);
  const id = (name: string) => `${name}:${source.id}`;
  return (
    <fieldset className="grid gap-4 rounded-lg border p-3">
      <legend className="px-1 text-sm font-medium">{label}</legend>
      <Readout label="Source URL">
        <a
          className="font-mono text-sm break-all text-primary underline-offset-4 hover:underline"
          href={source.url}
          rel="noreferrer"
          target="_blank"
        >
          {source.url}
        </a>
      </Readout>
      <Readout label="Source status">
        <Badge variant="secondary">{source.reviewStatus}</Badge>
      </Readout>
      <FormField label="Rights class" htmlFor={id("rights_class")}>
        <NamedSelect
          id={id("rights_class")}
          name={id("rights_class")}
          value={fields.rightsClass}
          onValueChange={(rightsClass) => onChange({ rightsClass })}
          emptyLabel="Not set"
          disabled={!open}
          options={rightsClassOptions()}
        />
      </FormField>
      <FormField label="Content hash" htmlFor={id("content_hash")}>
        <Input
          id={id("content_hash")}
          className="font-mono"
          name={id("content_hash")}
          value={fields.contentHash}
          spellCheck={false}
          disabled={!open}
          onChange={(event) => onChange({ contentHash: event.target.value })}
        />
      </FormField>
      {open ? (
        <div className="grid gap-2">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" type="submit" name="intent" value={`hash:${source.id}`} disabled={pending}>
              Fetch and hash
            </Button>
            <Button
              variant="outline"
              type="submit"
              name="intent"
              value={`upload-hash:${source.id}`}
              disabled={pending}
            >
              Upload and hash
            </Button>
            <Input type="file" className="max-w-xs" name={id("upload_file")} disabled={pending} />
          </div>
          <p className="text-sm text-muted-foreground">
            Upload and hash stores a sha256 of the file you choose. For a PDF that is the document bytes. For an HTML
            page saved from your browser, the saved copy can differ from what the server would send. Files over 4 MB
            cannot be uploaded; clear the file before Save or Approve.
          </p>
        </div>
      ) : null}
      <FormField label="Source publication date" htmlFor={id("publication_date")}>
        <Input
          id={id("publication_date")}
          name={id("publication_date")}
          className="font-mono"
          placeholder="YYYY-MM-DD"
          value={fields.publicationDate}
          spellCheck={false}
          disabled={!open}
          onChange={(event) => onChange({ publicationDate: event.target.value })}
        />
        <p className="text-sm text-muted-foreground">
          {open
            ? `Required to approve. The date the document was published. ${DATE_SHAPE_ERROR}`
            : fields.publicationDate === ""
              ? "The approved source has no publication date and is not edited here."
              : "The source is approved and is not edited here."}
        </p>
      </FormField>
      <FormField label="Locator" htmlFor={id("locator")}>
        <Input
          id={id("locator")}
          name={id("locator")}
          value={fields.locator}
          onChange={(event) => onChange({ locator: event.target.value })}
        />
      </FormField>
    </fieldset>
  );
}

function sourceLine(source: ClaimSourceRow): string {
  const name = source.shortId ? `${source.shortId} · ${source.publisher}` : source.publisher;
  return source.publicationDate ? `${name} · ${source.publicationDate}` : name;
}

export type SourceClaimLink = {
  claimId: string;
  reviewStatus: string;
  fromName: string;
  relation: string;
  toName: string;
};

function EntitySide({
  id,
  name,
  shortId,
  kind,
  jurisdiction,
  description,
  status,
}: {
  id: string;
  name: string;
  shortId: string;
  kind: string;
  jurisdiction: string;
  description: string;
  status: string;
}) {
  const problem = isOpenEntity(status)
    ? entityApprovalProblems({ name, kind, jurisdiction, description })
    : null;
  return (
    <div className="grid gap-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <a className="font-medium break-words underline-offset-4 hover:underline" href={`/drafts/entities/${id}`}>
          {name || "Unnamed entity"}
        </a>
        <EntityStatusBadge status={status} />
      </div>
      <p className="text-muted-foreground break-words">
        {[shortId, kind, jurisdiction || "No jurisdiction"].filter((part) => part !== "").join(" · ")}
      </p>
      <p className="break-words">{description === "" ? "Missing" : description}</p>
      {problem ? <p className="text-destructive">{problem}</p> : null}
    </div>
  );
}

function EntityCard({ row }: { row: DraftRow }) {
  const open =
    isOpenEntity(row.fromStatus) || isOpenEntity(row.toStatus);
  return (
    <section className="grid gap-3 rounded-lg border p-3" aria-labelledby="claim-entities">
      <h2 id="claim-entities" className="text-base font-semibold">
        Entities
      </h2>
      <EntitySide
        id={row.fromEntityId}
        name={row.fromName}
        shortId={row.fromShortId}
        kind={row.fromKind}
        jurisdiction={row.fromJurisdiction}
        description={row.fromDescription}
        status={row.fromStatus}
      />
      <EntitySide
        id={row.toEntityId}
        name={row.toName}
        shortId={row.toShortId}
        kind={row.toKind}
        jurisdiction={row.toJurisdiction}
        description={row.toDescription}
        status={row.toStatus}
      />
      {open ? (
        <label className="flex items-start gap-2 text-sm" htmlFor="confirm_entities">
          <input id="confirm_entities" className="mt-1" type="checkbox" name="confirm_entities" value="yes" />
          <span>
            {ALSO_APPROVE_ENTITIES}
            <span className="mt-1 block text-muted-foreground">{ALSO_APPROVE_ENTITIES_HELP}</span>
          </span>
        </label>
      ) : null}
    </section>
  );
}

export function DraftEditor({
  row,
  candidates = [],
  siblings = [],
  sharedCount = 1,
}: {
  row: DraftRow;
  candidates?: DraftRow[];
  siblings?: SourceClaimLink[];
  sharedCount?: number;
}) {
  const [state, action, pending] = useActionState(updateDraft, start);
  const [attachState, attachAction, attaching] = useActionState(attachDraftToClaim, start);
  const busy = pending || attaching;
  const targetRef = useRef<HTMLInputElement>(null);
  const [fields, setFields] = useState<Record<string, SourceFields>>(() =>
    Object.fromEntries(
      row.sources.map((source) => [
        source.id,
        {
          rightsClass: source.rightsClass,
          contentHash: source.contentHash,
          publicationDate: source.publicationDate,
          locator: source.locator,
        },
      ]),
    ),
  );
  const [relation, setRelation] = useState(row.relation);
  const [legalState, setLegalState] = useState(row.legalState);
  const [body, setBody] = useState(row.body);
  const [relationshipDate, setRelationshipDate] = useState(row.relationshipDate);
  const otherDates = [
    { label: "Published", value: row.publishedAt },
    { label: "Adopted", value: row.adoptedAt },
    { label: "Applicable from", value: row.applicableFrom },
    { label: "Observed", value: row.observedAt },
  ].filter((item) => item.value !== "");
  const timelineDate = approvedClaimDate({
    ...row,
    relationshipDate,
    sources: row.sources.map((source) => ({
      sourceId: source.id,
      sourceStatus: source.reviewStatus,
      publicationDate: fields[source.id]?.publicationDate ?? "",
    })),
  });
  const canAttach = row.sources.length === 1 && candidates.length > 0;
  return (
    <Card>
      <CardContent className="grid gap-4">
        <form action={action} className="grid gap-4" encType="multipart/form-data">
          <input type="hidden" name="claim_id" value={row.claimId} />
          {/* A button with a function formAction cannot carry its own name and value. */}
          <input ref={targetRef} type="hidden" name="target_claim_id" defaultValue="" />
          {sharedCount > 1 ? (
            <p className="text-sm leading-6 text-muted-foreground">
              This source is shared by {sharedCount} claims. Rights, hash and date apply to all of them.
            </p>
          ) : null}
          {row.sources.map((source, index) => (
            <SourceBlock
              key={source.id}
              source={source}
              label={source.shortId || `Source ${index + 1}`}
              fields={fields[source.id]}
              pending={busy}
              onChange={(patch) =>
                setFields((current) => ({ ...current, [source.id]: { ...current[source.id], ...patch } }))
              }
            />
          ))}
          {siblings.length > 0 ? (
            <section className="grid gap-2" aria-labelledby="other-claims">
              <h2 id="other-claims" className="text-base font-semibold">
                Other claims from this source
              </h2>
              <ul className="grid gap-2">
                {siblings.map((sibling) => {
                  const href =
                    sibling.reviewStatus === "approved"
                      ? `/confirmed/${sibling.claimId}`
                      : `/drafts/${sibling.claimId}`;
                  return (
                    <li key={sibling.claimId} className="text-sm break-words">
                      <a className="text-primary underline-offset-4 hover:underline" href={href}>
                        {claimHeadline(sibling.fromName, sibling.relation, sibling.toName)}
                      </a>
                      <span className="text-muted-foreground"> · {sibling.reviewStatus}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          <FormField label="Relation" htmlFor="relation">
            <Input
              id="relation"
              name="relation"
              value={relation}
              onChange={(event) => setRelation(event.target.value)}
            />
          </FormField>
          <FormField label="Legal state" htmlFor="legal_state">
            <NamedSelect
              id="legal_state"
              name="legal_state"
              value={legalState}
              onValueChange={setLegalState}
              emptyLabel="Not set"
              options={legalStateOptions()}
            />
          </FormField>
          <FormField label="Abstract" htmlFor="body">
            <div className="grid gap-2">
              {row.bodyAiSuggested ? <Badge variant="outline">AI-suggested</Badge> : null}
              <Textarea
                id="body"
                name="body"
                className="min-h-40"
                value={body}
                onChange={(event) => setBody(event.target.value)}
              />
              {row.bodyAiSuggested ? (
                <label className="flex items-start gap-2 text-sm" htmlFor="confirm_body">
                  <input id="confirm_body" className="mt-1" type="checkbox" name="confirm_body" value="yes" />
                  <span>I checked this text against the source</span>
                </label>
              ) : null}
            </div>
          </FormField>
          <FormField label="Relationship date" htmlFor="relationship_date">
            <Input
              id="relationship_date"
              name="relationship_date"
              className="font-mono"
              placeholder="YYYY-MM-DD"
              value={relationshipDate}
              spellCheck={false}
              onChange={(event) => setRelationshipDate(event.target.value)}
            />
            <p className="text-sm text-muted-foreground">
              The date of the relationship itself, when it differs from the publication date.
              Optional. Left empty, approval copies a source publication date onto the claim: the
              most precise one, then the earliest.
            </p>
          </FormField>
          {otherDates.length > 0 ? (
            <Readout label="Other claim dates">
              {otherDates.map((item) => `${item.label} ${item.value}`).join(" · ")}
            </Readout>
          ) : null}
          <Readout label="Timeline date">
            {timelineDate === "" ? "None yet. Approval needs a date." : timelineDate}
          </Readout>
          <EntityCard row={row} />
          {state.error ? <Notice tone="error">{state.error}</Notice> : null}
          {state.ok ? <Notice tone="ok">Saved.</Notice> : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" type="submit" name="intent" value="save" disabled={busy}>
              Save draft
            </Button>
            <Button type="submit" name="intent" value="approve" disabled={busy}>
              Approve as new claim
            </Button>
          </div>
          {canAttach ? (
            <section className="grid gap-3 border-t pt-4" aria-labelledby="existing-claims">
              <h2 id="existing-claims" className="text-base font-semibold">
                Existing claims between these two entities
              </h2>
              <p className="text-sm leading-6 text-muted-foreground">
                The existing claim keeps its wording and dates. This article is added as another
                source. This draft is then removed.
              </p>
              {candidates.map((candidate) => {
                const claimDate = linkDate(candidate);
                return (
                  <div key={candidate.claimId} className="grid gap-2 rounded-lg border p-3">
                    <p className="text-sm font-medium break-words">
                      {claimHeadline(candidate.fromName, candidate.relation, candidate.toName)}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {[
                        candidate.legalState ? legalStateLabel(candidate.legalState) : "No legal state",
                        claimDate ? `Claim date ${claimDate}` : "No claim date",
                        `Version ${candidate.version}`,
                      ].join(" · ")}
                    </p>
                    <ul className="grid gap-1 text-sm">
                      {candidate.sources.map((source) => (
                        <li key={source.id} className="break-words">
                          <a
                            className="text-primary underline-offset-4 hover:underline"
                            href={source.url}
                            rel="noreferrer"
                            target="_blank"
                          >
                            {source.title || source.url}
                          </a>
                          <span className="text-muted-foreground"> — {sourceLine(source)}</span>
                        </li>
                      ))}
                    </ul>
                    <div>
                      <Button
                        variant="outline"
                        type="submit"
                        formAction={attachAction}
                        onClick={() => {
                          if (targetRef.current) targetRef.current.value = candidate.claimId;
                        }}
                        disabled={busy}
                      >
                        Add this source to that claim
                      </Button>
                    </div>
                  </div>
                );
              })}
              {attachState.error ? <Notice tone="error">{attachState.error}</Notice> : null}
            </section>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
