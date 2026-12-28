import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FlagClaim } from "../components/public-submission-dialog";
import { TimelineClaimRow } from "../components/timeline-claim-row";
import { messages } from "../lib/messages";
import type { TimelineRow } from "../lib/timeline-rows";

test("FlagClaim renders a labelled dialog trigger with the Flag label", () => {
  const copy = messages().submissions;
  const claimText = "The venue is authorised under the pilot regime.";
  const html = renderToStaticMarkup(
    createElement(FlagClaim, { claimId: "claim-1", claimText }),
  );
  assert.match(html, /data-slot="dialog-trigger"/);
  assert.match(html, /type="button"/);
  assert.match(html, new RegExp(`aria-label="${escapeRegExp(copy.flagLabel.replace("{claim}", claimText))}"`));
  assert.match(html, new RegExp(`>${escapeRegExp(copy.flag)}<`));
  assert.match(html, /aria-hidden="true"/);
});

test("FlagClaim shortens long claim text in the accessible name", () => {
  const copy = messages().submissions;
  const claimText = `${"word ".repeat(40).trim()} more`;
  const html = renderToStaticMarkup(createElement(FlagClaim, { claimId: "claim-2", claimText }));
  const short = `${claimText.slice(0, 100).trimEnd()}…`;
  assert.match(html, new RegExp(`aria-label="${escapeRegExp(copy.flagLabel.replace("{claim}", short))}"`));
  assert.equal(html.includes(claimText), false);
});

test("an expanded timeline row keeps the Flag trigger in the action row", async () => {
  const { Window } = await import("happy-dom");
  const window = new Window({ url: "https://eu-dlt.local/timeline" });
  const assigned: Record<string, unknown> = {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    HTMLButtonElement: window.HTMLButtonElement,
    Node: window.Node,
    Element: window.Element,
    DocumentFragment: window.DocumentFragment,
    navigator: window.navigator,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    MutationObserver: window.MutationObserver,
    ResizeObserver: window.ResizeObserver,
    IntersectionObserver: window.IntersectionObserver,
    DOMRect: window.DOMRect,
    Event: window.Event,
    MouseEvent: window.MouseEvent,
    PointerEvent: window.PointerEvent,
    KeyboardEvent: window.KeyboardEvent,
  };
  for (const [key, value] of Object.entries(assigned)) {
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const copy = messages();
  const row: TimelineRow = {
    claimId: "claim-row-1",
    claimKey: "claim-row-1",
    dateRaw: "2026-12-11",
    headline: "ESMA updates the active account requirement.",
    body: "Firms must keep an active account.",
    from: { id: "esma", name: "ESMA", shortId: "ESMA" },
    to: null,
    themes: [],
    sources: [{ id: "s1", shortId: "S331", title: "ESMA statement", url: "https://www.esma.europa.eu/a" }],
    mapEntityId: "esma",
  };

  const rootNode = document.createElement("div");
  document.body.appendChild(rootNode);
  await act(async () => {
    createRoot(rootNode).render(createElement(TimelineClaimRow, { row }));
  });

  assert.equal(document.querySelector('[data-slot="dialog-trigger"]'), null);
  const toggle = document.querySelector('button[aria-expanded="false"]') as HTMLButtonElement | null;
  assert.ok(toggle);
  await act(async () => {
    toggle.click();
  });

  const flag = document.querySelector('[data-slot="dialog-trigger"]') as HTMLButtonElement | null;
  assert.ok(flag);
  assert.equal(flag.getAttribute("type"), "button");
  assert.equal(flag.getAttribute("aria-label"), copy.submissions.flagLabel.replace("{claim}", `${row.headline} ${row.body}`));
  assert.match(flag.textContent ?? "", new RegExp(escapeRegExp(copy.submissions.flag)));
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  rootNode.remove();
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
