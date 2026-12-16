import { LEGAL_STATES, RIGHTS_CLASSES } from "./approval";
import { HAND_TOPIC, WEEKLY_TOPICS } from "./claim-list";
import { messages } from "./messages";

function legalStateLabels(): Record<(typeof LEGAL_STATES)[number], string> {
  return messages().legalState;
}

const TOPIC_LABELS: Record<(typeof WEEKLY_TOPICS)[number], string> = {
  dltpr: "DLT Pilot Regime",
  misp: "Market integration and supervision",
  "pontes-appia": "Pontes and Appia",
};

const RIGHTS_LABELS: Record<(typeof RIGHTS_CLASSES)[number], string> = {
  link_only: "Link only",
  summary_ok: "Summary allowed",
  short_quote: "Short quote",
  do_not_use: "Do not use",
};

export function legalStateLabel(value: string): string {
  if (value === "") return "";
  if ((LEGAL_STATES as readonly string[]).includes(value)) {
    return legalStateLabels()[value as (typeof LEGAL_STATES)[number]];
  }
  return value;
}

export function topicLabel(value: string): string {
  if (value === HAND_TOPIC) return HAND_TOPIC;
  if ((WEEKLY_TOPICS as readonly string[]).includes(value)) {
    return TOPIC_LABELS[value as (typeof WEEKLY_TOPICS)[number]];
  }
  return value;
}

export function rightsClassLabel(value: string): string {
  if (value === "") return "";
  if ((RIGHTS_CLASSES as readonly string[]).includes(value)) {
    return RIGHTS_LABELS[value as (typeof RIGHTS_CLASSES)[number]];
  }
  return value;
}

export function legalStateOptions(): { value: string; label: string }[] {
  return LEGAL_STATES.map((value) => ({ value, label: legalStateLabel(value) }));
}

export function rightsClassOptions(): { value: string; label: string }[] {
  return RIGHTS_CLASSES.map((value) => ({ value, label: rightsClassLabel(value) }));
}

export function topicOptions(extra = ""): { value: string; label: string }[] {
  const options: { value: string; label: string }[] = WEEKLY_TOPICS.map((value) => ({
    value,
    label: topicLabel(value),
  }));
  options.push({ value: HAND_TOPIC, label: topicLabel(HAND_TOPIC) });
  if (extra !== "" && extra !== HAND_TOPIC && !(WEEKLY_TOPICS as readonly string[]).includes(extra)) {
    options.push({ value: extra, label: topicLabel(extra) });
  }
  return options;
}
