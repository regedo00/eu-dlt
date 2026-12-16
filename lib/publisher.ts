import { sourceUrlParts } from "./urls";

// English short names for the hosts the console already reads. A host that
// is not in this list falls back to the host itself, without "www.".

const NAMED: { suffix: string; label: string }[] = [
  { suffix: "esma.europa.eu", label: "ESMA" },
  { suffix: "ecb.europa.eu", label: "ECB" },
  { suffix: "consilium.europa.eu", label: "Council of the EU" },
  { suffix: "commission.europa.eu", label: "European Commission" },
  { suffix: "ec.europa.eu", label: "European Commission" },
  { suffix: "eur-lex.europa.eu", label: "EUR-Lex" },
  { suffix: "consob.it", label: "CONSOB" },
];

function matches(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

export function publisherLabel(url: string): string {
  const parts = sourceUrlParts(url);
  if (!parts.ok || parts.host === "") return "Unknown publisher";
  for (const item of NAMED) {
    if (matches(parts.host, item.suffix)) return item.label;
  }
  return parts.host.startsWith("www.") ? parts.host.slice(4) : parts.host;
}
