export function claimHeadline(fromName: string, relation: string, toName: string): string {
  const from = fromName.trim() || "Unknown";
  const verb = relation.trim() || "Not set";
  const to = toName.trim() || "Unknown";
  return `${from} — ${verb} — ${to}`;
}

export function showClaimAbstract(body: string, relation: string): boolean {
  const text = body.trim();
  if (text === "") return false;
  return text.toLowerCase() !== relation.trim().toLowerCase();
}

const SOURCE_SHORT_ID = /^S\d+$/;

function isQuotedWording(text: string): boolean {
  if (/["“”«»]/.test(text)) return true;
  const words = text.split(/\s+/).filter(Boolean);
  return words.length >= 6 && /[.!?]["”»]?$/.test(text);
}

export function pinpointReadout(value: string): { label: "Quote" | "Locator"; text: string } | null {
  const text = value.trim();
  if (text === "" || SOURCE_SHORT_ID.test(text)) return null;
  return { label: isQuotedWording(text) ? "Quote" : "Locator", text };
}
