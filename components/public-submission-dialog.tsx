"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Flag } from "lucide-react";
import { useMessages } from "@/components/messages-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fill } from "@/lib/messages";
import {
  ENTITY_HINT_MAX,
  HONEYPOT_FIELD,
  NOTE_MAX,
  PAGE_PATH_MAX,
  SOURCE_URL_MAX,
  validateSubmission,
} from "@/lib/submission-rules";
import { cn } from "@/lib/utils";

type Mode = { kind: "source_suggestion" } | { kind: "claim_flag"; claimId: string; claimText: string };
type FieldName = "source_url" | "entity_hint" | "note";
type Failure = { field: FieldName | null; text: string };

const FIELD_NAMES: readonly string[] = ["source_url", "entity_hint", "note"] satisfies FieldName[];

export function PublicSubmissionDialog({
  mode,
  className,
  children,
  label,
}: {
  mode: Mode;
  className?: string;
  children: React.ReactNode;
  /** Accessible name, when the visible text alone does not say which claim. */
  label?: string;
}) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) return;
        // Inside the public shell the dialog gets its colours. In full screen,
        // only the full-screen element and its children are drawn.
        const shell = triggerRef.current?.closest<HTMLElement>(".public-shell") ?? null;
        setContainer(document.fullscreenElement instanceof HTMLElement ? document.fullscreenElement : shell);
      }}
    >
      <DialogTrigger ref={triggerRef} type="button" aria-label={label} className={className}>
        {children}
      </DialogTrigger>
      <DialogContent container={container ?? undefined}>
        <SubmissionForm mode={mode} />
      </DialogContent>
    </Dialog>
  );
}

/** Report an issue / suggest a correction for a published claim. */
export function FlagClaim({ claimId, claimText, className }: { claimId: string; claimText: string; className?: string }) {
  const copy = useMessages().submissions;
  const short = claimText.length > 100 ? `${claimText.slice(0, 100).trimEnd()}…` : claimText;
  return (
    <PublicSubmissionDialog
      mode={{ kind: "claim_flag", claimId, claimText }}
      label={fill(copy.flagLabel, { claim: short })}
      className={cn(
        "touch-h inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-md border border-[var(--rule-soft,var(--border))] bg-[var(--surface,var(--muted))] px-2.5 font-mono text-[11px] font-medium text-[var(--ink-soft,var(--foreground))] hover:border-[var(--ink,var(--foreground))]/35 hover:bg-[var(--paper-2,var(--muted))] hover:text-[var(--ink,var(--foreground))] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        className,
      )}
    >
      <Flag className="size-3.5" aria-hidden />
      {copy.flag}
    </PublicSubmissionDialog>
  );
}

function SubmissionForm({ mode }: { mode: Mode }) {
  const copy = useMessages().submissions;
  const flag = mode.kind === "claim_flag";
  const text = flag ? copy.claim : copy.source;
  const id = useId();
  const formRef = useRef<HTMLFormElement | null>(null);
  const doneRef = useRef<HTMLParagraphElement | null>(null);
  // State changes only on the next render. A second click can come before it.
  const inFlight = useRef(false);
  const [phase, setPhase] = useState<"form" | "sending" | "done">("form");
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    if (phase === "done") doneRef.current?.focus();
  }, [phase]);

  function fail(issue: string, field: string | null | undefined, retryAfter = 0) {
    const errors: Record<string, string> = copy.errors;
    const known = FIELD_NAMES.includes(field ?? "") ? (field as FieldName) : null;
    let message = errors[issue] ?? copy.errors.failed;
    if (issue === "rate_limited") message = retryText(retryAfter);
    if (issue === "note_required" && !flag) message = copy.errors.failed;
    setFailure({ field: known, text: message });
    setPhase("form");
    if (known) formRef.current?.querySelector<HTMLElement>(`[name="${known}"]`)?.focus();
  }

  function retryText(seconds: number): string {
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    if (minutes === 1) return copy.errors.retryMinute;
    return minutes <= 90
      ? fill(copy.errors.retryMinutes, { count: minutes })
      : fill(copy.errors.retryHours, { count: Math.ceil(minutes / 60) });
  }

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const data = new FormData(event.currentTarget);
    const value = (name: string) => String(data.get(name) ?? "");
    const payload = {
      kind: mode.kind,
      source_url: value("source_url"),
      note: value("note"),
      page_path: `${window.location.pathname}${window.location.search}`.slice(0, PAGE_PATH_MAX),
      ...(mode.kind === "claim_flag" ? { claim_id: mode.claimId } : { entity_hint: value("entity_hint") }),
    };
    setFailure(null);
    const checked = validateSubmission(payload);
    if ("problem" in checked) {
      fail(checked.problem.issue, checked.problem.field);
      return;
    }
    inFlight.current = true;
    setPhase("sending");
    try {
      const response = await fetch("/api/submissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, [HONEYPOT_FIELD]: value(HONEYPOT_FIELD) }),
      });
      if (response.ok) {
        setPhase("done");
        return;
      }
      const body = (await response.json().catch(() => ({}))) as { error?: string; field?: string };
      fail(body.error ?? "failed", body.field, Number(response.headers.get("retry-after") ?? "0"));
    } catch {
      fail("failed", null);
    } finally {
      inFlight.current = false;
    }
  }

  if (phase === "done") {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{copy.doneTitle}</DialogTitle>
          <DialogDescription ref={doneRef} tabIndex={-1} role="status" className="outline-none">
            {text.done}
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-end">
          <DialogClose render={<Button className="touch-h h-10 px-4" />}>{copy.close}</DialogClose>
        </div>
      </>
    );
  }

  const field = (name: FieldName, hint?: string) => ({
    id: `${id}-${name}`,
    name,
    "aria-invalid": failure?.field === name || undefined,
    "aria-describedby":
      [failure?.field === name ? `${id}-error` : "", hint ? `${id}-${name}-hint` : ""].filter(Boolean).join(" ") ||
      undefined,
  });
  const problem = (name: FieldName | null) =>
    failure && failure.field === name ? (
      <p id={`${id}-error`} role="alert" className="text-sm leading-5 text-destructive">
        {failure.text}
      </p>
    ) : null;

  const url = (
    <div className="grid gap-1.5">
      <Label htmlFor={`${id}-source_url`}>{text.urlLabel}</Label>
      <Input
        {...field("source_url")}
        type="url"
        inputMode="url"
        autoComplete="off"
        maxLength={SOURCE_URL_MAX}
        placeholder={copy.urlPlaceholder}
        aria-required={!flag || undefined}
        className="touch-h h-10 dark:bg-transparent"
      />
      {problem("source_url")}
    </div>
  );
  const note = (
    <div className="grid gap-1.5">
      <Label htmlFor={`${id}-note`}>{text.noteLabel}</Label>
      <Textarea
        {...field("note")}
        maxLength={NOTE_MAX}
        aria-required={flag || undefined}
        className="max-h-48 min-h-20 dark:bg-transparent"
      />
      {problem("note")}
    </div>
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>{text.title}</DialogTitle>
        <DialogDescription>{text.intro}</DialogDescription>
      </DialogHeader>
      {mode.kind === "claim_flag" ? (
        <figure className="grid gap-1 border-l-2 border-[var(--rule-soft,var(--border))] pl-3">
          <figcaption className="font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase">
            {copy.claim.claimLabel}
          </figcaption>
          <blockquote className="line-clamp-5 text-sm leading-6 break-words">{mode.claimText}</blockquote>
        </figure>
      ) : null}
      {/* The browser's own bubbles are off: the messages below come from the catalog. */}
      <form ref={formRef} noValidate onSubmit={send} className="grid gap-4">
        {flag ? note : url}
        {flag ? (
          url
        ) : (
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-entity_hint`}>{copy.source.hintLabel}</Label>
            <Input {...field("entity_hint")} autoComplete="off" maxLength={ENTITY_HINT_MAX} className="touch-h h-10 dark:bg-transparent" />
            {problem("entity_hint")}
          </div>
        )}
        {flag ? null : note}
        <div aria-hidden="true" className="absolute -left-[9999px] size-px overflow-hidden">
          <label htmlFor={`${id}-${HONEYPOT_FIELD}`}>{copy.honeypotLabel}</label>
          <input id={`${id}-${HONEYPOT_FIELD}`} name={HONEYPOT_FIELD} type="text" tabIndex={-1} autoComplete="off" />
        </div>
        {problem(null)}
        <p className="text-xs leading-5 text-muted-foreground">{copy.privacy}</p>
        <div className="flex justify-end gap-2">
          <DialogClose render={<Button type="button" variant="outline" className="touch-h h-10 px-4" />}>
            {copy.cancel}
          </DialogClose>
          {/* Focusable, so keyboard focus does not drop out of the dialog while it sends. */}
          <Button type="submit" className="touch-h h-10 px-4" disabled={phase === "sending"} focusableWhenDisabled>
            {phase === "sending" ? copy.sending : text.submit}
          </Button>
        </div>
      </form>
    </>
  );
}
