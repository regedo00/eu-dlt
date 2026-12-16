import { APPROVE_ENTITY_DESCRIPTION, DESCRIPTION_TOO_LONG } from "./confirmed-edit";

export { DESCRIPTION_TOO_LONG };

export const ENTITY_THEME_DUPLICATE = "This entity already has that theme. Reload and try again.";

export const THEME_DUPLICATE = "That theme already exists.";

const OPEN_DRAFT_URL = "This URL already has an open draft.";

function uniqueConstraint(message: string): string {
  return /unique constraint "([^"]+)"/.exec(message)?.[1] ?? "";
}

export function dbMessage(error: { code?: string; message?: string } | null, fallback: string): string {
  if (!error) return fallback;
  if (error.code === "23505") {
    const constraint = uniqueConstraint(error.message ?? "");
    if (constraint === "entity_themes_pkey") return ENTITY_THEME_DUPLICATE;
    if (constraint === "themes_pkey" || constraint === "themes_label_key") return THEME_DUPLICATE;
    return OPEN_DRAFT_URL;
  }
  const message = error.message ?? "";
  if (/sb_secret|service_role|eyJ|password|bearer /i.test(message)) return fallback;
  if (error.code === "23514" && message.includes("entities_approved_description")) {
    return APPROVE_ENTITY_DESCRIPTION;
  }
  if (error.code === "23514" && message.includes("entities_description_length")) {
    return DESCRIPTION_TOO_LONG;
  }
  if (message === "") return fallback;
  return message;
}
