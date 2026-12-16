import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";

const window = new Window({ url: "https://dlt-finance.local/drafts/example" });
const assigned: Record<string, unknown> = {
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement,
  HTMLFormElement: window.HTMLFormElement,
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
  customElements: window.customElements,
  Event: window.Event,
  MouseEvent: window.MouseEvent,
  PointerEvent: window.PointerEvent,
  KeyboardEvent: window.KeyboardEvent,
  FocusEvent: window.FocusEvent,
  InputEvent: window.InputEvent,
};
for (const [key, value] of Object.entries(assigned)) {
  Object.defineProperty(globalThis, key, { value, configurable: true });
}
Object.defineProperty(globalThis, "FormData", { value: window.FormData, configurable: true });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function options(values: readonly string[]) {
  return values.map((value) => ({ value, label: value }));
}

function posted(form: HTMLFormElement): Record<string, string> {
  const data = new (window.FormData as unknown as typeof FormData)(form);
  return Object.fromEntries([...data.entries()].map(([key, value]) => [key, String(value)]));
}

test("a changed rights class is posted with the legal state and the content hash", async () => {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  async function choose(id: string, label: string) {
    const trigger = document.querySelector(`#${id}`) as HTMLElement;
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      trigger.click();
    });
    const option = [...document.querySelectorAll("[role='option']")].find(
      (node) => node.textContent === label,
    );
    assert.ok(option, label);
    await act(async () => {
      option.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
      (option as HTMLElement).click();
    });
  }
  const { NamedSelect } = await import("../components/named-select");
  const { LEGAL_STATES, RIGHTS_CLASSES } = await import("../lib/approval");
  const rootNode = document.createElement("div");
  document.body.appendChild(rootNode);
  function Editor() {
    const [rightsClass, setRightsClass] = React.useState("");
    const [legalState, setLegalState] = React.useState("adopted");
    const [contentHash, setContentHash] = React.useState("ab".repeat(32));
    return React.createElement(
      "form",
      { id: "draft-fields" },
      React.createElement(NamedSelect, {
        id: "legal_state",
        name: "legal_state",
        value: legalState,
        onValueChange: setLegalState,
        emptyLabel: "Not set",
        options: options(LEGAL_STATES),
      }),
      React.createElement(NamedSelect, {
        id: "rights_class",
        name: "rights_class",
        value: rightsClass,
        onValueChange: setRightsClass,
        emptyLabel: "Not set",
        options: options(RIGHTS_CLASSES),
      }),
      React.createElement("input", {
        id: "content_hash",
        name: "content_hash",
        value: contentHash,
        onChange: (event: Event) => setContentHash((event.target as HTMLInputElement).value),
      }),
      React.createElement("button", { type: "submit", name: "intent", value: "approve" }, "Approve"),
    );
  }
  await act(async () => {
    createRoot(rootNode).render(React.createElement(Editor));
  });
  const form = document.querySelector("#draft-fields") as HTMLFormElement;
  assert.equal(posted(form).rights_class, "");
  assert.equal(posted(form).legal_state, "adopted");
  assert.equal(posted(form).content_hash, "ab".repeat(32));

  await choose("rights_class", "summary_ok");
  await choose("legal_state", "in_force");
  const fields = posted(form);
  assert.equal(fields.rights_class, "summary_ok");
  assert.equal(fields.legal_state, "in_force");
  assert.equal(fields.content_hash, "ab".repeat(32));
  assert.equal(document.querySelector("#rights_class")?.textContent?.includes("summary_ok"), true);
  const rightsInputs = [...form.querySelectorAll("input[name='rights_class']")];
  assert.equal(rightsInputs.length, 1);
  assert.equal(rightsInputs[0]?.getAttribute("type"), "hidden");
  rootNode.remove();
});
