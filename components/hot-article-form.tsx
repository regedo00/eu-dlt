"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { acceptHotArticle, suggestHotArticle } from "@/app/drafts/actions";
import { FormField } from "@/components/form-field";
import { NamedSelect } from "@/components/named-select";
import { Notice } from "@/components/notice";
import { Readout } from "@/components/readout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LEGAL_STATES } from "@/lib/approval";
import { CANONICAL_KIND_LABELS } from "@/lib/categorize-task";
import type { FilledDraft } from "@/lib/hot-article";
import { hotArticleTrigger } from "@/lib/hot-article-url";
import {
  blankClaim,
  isNewParty,
  joinGaps,
  MODEL_SILENCE_ERROR,
  settleSuggest,
  suggestionGaps,
  type HotArticleClaim,
  type HotArticleFields,
  type HotArticleSaveResult,
  type SuggestResult,
} from "@/lib/hot-article-suggest";

const PAUSE_MS = 700;

function rethrowNextControlFlow(error: unknown): void {
  if (typeof error !== "object" || error === null || !("digest" in error)) return;
  const digest = String((error as { digest?: unknown }).digest);
  if (digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_HTTP_ERROR_FALLBACK")) {
    throw error;
  }
}

export function HotArticleForm() {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [errorHref, setErrorHref] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fields, setFields] = useState<HotArticleFields | null>(null);
  const [drafts, setDrafts] = useState<FilledDraft[] | null>(null);
  const [aiOrigin, setAiOrigin] = useState<boolean[]>([]);
  const generation = useRef(0);
  const pendingUrl = useRef<string | null>(null);
  const suggestedUrl = useRef<string | null>(null);
  const savingRef = useRef(false);

  const run = useCallback(async (value: string, when: "pause" | "blur") => {
    const gate = hotArticleTrigger(value, when);
    if (gate.action === "wait") return;
    if (gate.action === "reject") {
      generation.current += 1;
      pendingUrl.current = null;
      suggestedUrl.current = null;
      setPending(false);
      setFields(null);
      setAiOrigin([]);
      setDrafts(null);
      setNotice("");
      setError(gate.error);
      setErrorHref("");
      return;
    }
    if (
      savingRef.current ||
      suggestedUrl.current === gate.url ||
      pendingUrl.current === gate.url
    ) {
      return;
    }
    const ticket = generation.current + 1;
    generation.current = ticket;
    pendingUrl.current = gate.url;
    setPending(true);
    setError("");
    setErrorHref("");
    setNotice("");
    setDrafts(null);
    let result: SuggestResult;
    try {
      result = await settleSuggest(suggestHotArticle(gate.url));
    } catch (caught) {
      rethrowNextControlFlow(caught);
      result = { ok: false, error: MODEL_SILENCE_ERROR };
    }
    if (generation.current !== ticket) return;
    pendingUrl.current = null;
    setPending(false);
    if (!result.ok) {
      setFields(null);
      setAiOrigin([]);
      setNotice("");
      setError(result.error);
      setErrorHref(result.href ?? "");
      return;
    }
    suggestedUrl.current = gate.url;
    setNotice(result.notice);
    setFields(result.fields);
    setAiOrigin(result.fields.claims.map((claim) => claim.bodyAiSuggested));
  }, []);

  useEffect(() => {
    const handle = setTimeout(() => {
      void run(url, "pause");
    }, PAUSE_MS);
    return () => clearTimeout(handle);
  }, [run, url]);

  const gaps = fields ? suggestionGaps(fields) : [];
  const sourceGaps = gaps.filter((gap) => !gap.startsWith("Claim "));

  function editSource<Key extends "title" | "publicationDate">(key: Key, value: HotArticleFields[Key]) {
    setFields((current) => (current ? { ...current, [key]: value } : current));
  }

  function editClaim(index: number, patch: Partial<HotArticleClaim>) {
    setFields((current) => {
      if (!current) return current;
      return {
        ...current,
        claims: current.claims.map((claim, claimIndex) =>
          claimIndex === index ? { ...claim, ...patch } : claim,
        ),
      };
    });
  }

  function addClaim() {
    setFields((current) => {
      if (!current || current.claims.length >= 3) return current;
      return { ...current, claims: [...current.claims, blankClaim()] };
    });
    setAiOrigin((current) => (current.length >= 3 ? current : [...current, false]));
  }

  function removeClaim(index: number) {
    setFields((current) => {
      if (!current || current.claims.length <= 1) return current;
      return { ...current, claims: current.claims.filter((_, claimIndex) => claimIndex !== index) };
    });
    setAiOrigin((current) => current.filter((_, claimIndex) => claimIndex !== index));
  }

  async function accept() {
    if (!fields || savingRef.current) return;
    const ticket = generation.current;
    savingRef.current = true;
    setSaving(true);
    setError("");
    setErrorHref("");
    let result: HotArticleSaveResult;
    try {
      result = await acceptHotArticle(fields);
    } catch (caught) {
      rethrowNextControlFlow(caught);
      result = { ok: false, error: "The draft was not saved." };
    }
    savingRef.current = false;
    setSaving(false);
    if (generation.current !== ticket) return;
    if (!result.ok) {
      setError(result.error);
      setErrorHref(result.href ?? "");
      return;
    }
    setFields(null);
    setAiOrigin([]);
    setDrafts(result.drafts);
  }

  return (
    <Card>
      <CardContent>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run(url, "blur");
          }}
        >
          <FormField label="English source URL" htmlFor="url">
            <div className="flex items-center gap-2">
              <Input
                id="url"
                name="url"
                type="url"
                required
                className="min-w-0 flex-1"
                placeholder="https://"
                value={url}
                aria-busy={pending}
                onBlur={() => {
                  void run(url, "blur");
                }}
                onChange={(event) => {
                  const next = event.target.value;
                  setUrl(next);
                  generation.current += 1;
                  pendingUrl.current = null;
                  setPending(false);
                  const gate = hotArticleTrigger(next, "blur");
                  if (!(gate.action === "categorize" && gate.url === suggestedUrl.current)) {
                    suggestedUrl.current = null;
                    setFields(null);
                    setAiOrigin([]);
                    setDrafts(null);
                    setNotice("");
                    setError("");
                    setErrorHref("");
                  }
                }}
              />
              <Button type="submit" variant="outline" disabled={pending || saving}>
                Read page
              </Button>
            </div>
          </FormField>
          {pending ? (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              Reading the page.
            </p>
          ) : null}
          {error ? (
            <Notice tone="error">
              {error}
              {errorHref ? (
                <>
                  {" "}
                  <a className="underline underline-offset-4" href={errorHref}>
                    {errorHref.startsWith("/confirmed/") ? "Open confirmed claim" : "Open draft"}
                  </a>
                </>
              ) : null}
            </Notice>
          ) : null}
          {fields ? (
            <>
              <p className="text-sm text-muted-foreground">
                This is a suggestion. Nothing is saved until you save the drafts.
              </p>
              {notice ? <Notice tone="error">{notice}</Notice> : null}
              <FormField label="Document title" htmlFor="title">
                <Input
                  id="title"
                  name="title"
                  value={fields.title}
                  onChange={(event) => editSource("title", event.target.value)}
                />
              </FormField>
              <FormField label="Publication date" htmlFor="publication_date">
                <Input
                  id="publication_date"
                  name="publication_date"
                  className="font-mono"
                  placeholder="YYYY-MM-DD"
                  spellCheck={false}
                  value={fields.publicationDate}
                  onChange={(event) => editSource("publicationDate", event.target.value)}
                />
                <p className="text-sm text-muted-foreground">
                  Required. The date the document was published: YYYY, YYYY-MM, or YYYY-MM-DD.
                </p>
              </FormField>
              {fields.claims.map((claim, index) => (
                <ClaimCard
                  key={index}
                  index={index}
                  total={fields.claims.length}
                  claim={claim}
                  aiOrigin={aiOrigin[index] === true}
                  onChange={(patch) => editClaim(index, patch)}
                  onRemove={() => removeClaim(index)}
                />
              ))}
              {fields.claims.length < 3 ? (
                <div>
                  <Button type="button" variant="outline" disabled={saving || pending} onClick={addClaim}>
                    Add claim
                  </Button>
                </div>
              ) : null}
              {sourceGaps.length > 0 || gaps.some((gap) => gap.startsWith("Claim ")) ? (
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  {sourceGaps.length > 0 ? `Still missing ${joinGaps(sourceGaps)}. ` : ""}
                  {gaps.filter((gap) => gap.startsWith("Claim ")).join(" ")}
                </p>
              ) : null}
              <div>
                <Button type="button" disabled={saving || pending} onClick={() => void accept()}>
                  Save drafts
                </Button>
              </div>
              {saving ? (
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  Saving the drafts.
                </p>
              ) : null}
            </>
          ) : null}
          {drafts ? (
            <>
              <Notice tone="ok">Saved as drafts. Open each one from the list to approve it.</Notice>
              {drafts.map((draft, index) => (
                <div key={draft.claimId} className="grid gap-3 rounded-lg border p-3">
                  <p className="text-sm font-medium">Claim {index + 1}</p>
                  <Readout label="Relation">{draft.relation}</Readout>
                  <Readout label="Legal state">{draft.legalState}</Readout>
                  <Readout label="Abstract">{draft.body}</Readout>
                  <Readout label="Locator">{draft.locator}</Readout>
                  <Readout label="Status">draft</Readout>
                  <div>
                    <Button
                      nativeButton={false}
                      variant="outline"
                      render={<a href={`/drafts/${draft.claimId}`} />}
                    >
                      Open draft
                    </Button>
                  </div>
                </div>
              ))}
            </>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}

function ClaimCard({
  index,
  total,
  claim,
  aiOrigin,
  onChange,
  onRemove,
}: {
  index: number;
  total: number;
  claim: HotArticleClaim;
  aiOrigin: boolean;
  onChange: (patch: Partial<HotArticleClaim>) => void;
  onRemove: () => void;
}) {
  const suffix = `-${index + 1}`;
  return (
    <fieldset className="grid gap-4 rounded-lg border p-3">
      <legend className="px-1 text-sm font-medium">
        Claim {index + 1} of {total}
      </legend>
      <FormField label="Publisher" htmlFor={`publisher_name${suffix}`}>
        <Input
          id={`publisher_name${suffix}`}
          name={`publisher_name${suffix}`}
          value={claim.publisherName}
          onChange={(event) => onChange({ publisherName: event.target.value })}
        />
      </FormField>
      <FormField label="Publisher kind" htmlFor={`publisher_kind${suffix}`}>
        <NamedSelect
          id={`publisher_kind${suffix}`}
          name={`publisher_kind${suffix}`}
          value={claim.publisherKind}
          onValueChange={(value) => onChange({ publisherKind: value })}
          emptyLabel="Not set"
          options={CANONICAL_KIND_LABELS.map((value) => ({ value, label: value }))}
        />
      </FormField>
      <PartyJurisdiction
        id={`publisher_jurisdiction${suffix}`}
        label="Publisher jurisdiction"
        name={claim.publisherName}
        match={claim.publisherMatch}
        value={claim.publisherJurisdiction}
        onChange={(value) => onChange({ publisherJurisdiction: value })}
      />
      <FormField label="Subject" htmlFor={`subject_name${suffix}`}>
        <Input
          id={`subject_name${suffix}`}
          name={`subject_name${suffix}`}
          value={claim.subjectName}
          onChange={(event) => onChange({ subjectName: event.target.value })}
        />
      </FormField>
      <FormField label="Subject kind" htmlFor={`subject_kind${suffix}`}>
        <NamedSelect
          id={`subject_kind${suffix}`}
          name={`subject_kind${suffix}`}
          value={claim.subjectKind}
          onValueChange={(value) => onChange({ subjectKind: value })}
          emptyLabel="Not set"
          options={CANONICAL_KIND_LABELS.map((value) => ({ value, label: value }))}
        />
      </FormField>
      <PartyJurisdiction
        id={`subject_jurisdiction${suffix}`}
        label="Subject jurisdiction"
        name={claim.subjectName}
        match={claim.subjectMatch}
        value={claim.subjectJurisdiction}
        onChange={(value) => onChange({ subjectJurisdiction: value })}
      />
      <FormField label="Relation" htmlFor={`relation${suffix}`}>
        <Input
          id={`relation${suffix}`}
          name={`relation${suffix}`}
          value={claim.relation}
          onChange={(event) => onChange({ relation: event.target.value })}
        />
      </FormField>
      <FormField label="Legal state" htmlFor={`legal_state${suffix}`}>
        <NamedSelect
          id={`legal_state${suffix}`}
          name={`legal_state${suffix}`}
          value={claim.legalState}
          onValueChange={(value) => onChange({ legalState: value })}
          emptyLabel="Not set"
          options={LEGAL_STATES.map((value) => ({ value, label: value }))}
        />
      </FormField>
      <FormField label="Abstract" htmlFor={`body${suffix}`}>
        <div className="grid gap-2">
          {claim.bodyAiSuggested ? <Badge variant="outline">AI-suggested</Badge> : null}
          <Textarea
            id={`body${suffix}`}
            name={`body${suffix}`}
            className="min-h-32"
            value={claim.body}
            onChange={(event) => onChange({ body: event.target.value })}
          />
          {aiOrigin ? (
            <label className="flex items-start gap-2 text-sm" htmlFor={`confirm_body${suffix}`}>
              <input
                id={`confirm_body${suffix}`}
                className="mt-1"
                type="checkbox"
                checked={!claim.bodyAiSuggested}
                onChange={(event) => onChange({ bodyAiSuggested: !event.target.checked })}
              />
              <span>I checked this text against the source</span>
            </label>
          ) : null}
        </div>
      </FormField>
      <FormField label="Locator" htmlFor={`locator${suffix}`}>
        <Input
          id={`locator${suffix}`}
          name={`locator${suffix}`}
          value={claim.locator}
          onChange={(event) => onChange({ locator: event.target.value })}
        />
      </FormField>
      <div>
        <Button type="button" variant="outline" disabled={total <= 1} onClick={onRemove}>
          Remove
        </Button>
      </div>
    </fieldset>
  );
}

function PartyJurisdiction({
  id,
  label,
  name,
  match,
  value,
  onChange,
}: {
  id: string;
  label: string;
  name: string;
  match: string;
  value: string;
  onChange: (value: string) => void;
}) {
  if (name.trim() === "") return null;
  if (!isNewParty(name, match)) {
    return (
      <p className="text-sm text-muted-foreground">
        Existing entity {match}. The draft links to it. Its kind and jurisdiction are not changed.
      </p>
    );
  }
  return (
    <FormField label={label} htmlFor={id}>
      <Input
        id={id}
        name={id}
        placeholder="EU, DE, International"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <p className="text-sm text-muted-foreground">New entity. A jurisdiction is required.</p>
    </FormField>
  );
}
