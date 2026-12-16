import { sourceUrlParts, sourceUrlProblem, URL_LENGTH_ERROR, URL_PASSWORD_ERROR } from "./urls";

export type HotArticleTrigger =
  | { action: "wait" }
  | { action: "reject"; error: string }
  | { action: "categorize"; url: string };

// A short pause categorizes a URL with a path, or a host of three or more
// labels. A shorter host waits until the field is left.
export function hotArticleTrigger(raw: string, when: "pause" | "blur"): HotArticleTrigger {
  const url = raw.trim();
  if (url === "") return { action: "wait" };
  if (url.length > 2000) return { action: "reject", error: URL_LENGTH_ERROR };
  if (/:\/\/[^/?#]*@/.test(url)) return { action: "reject", error: URL_PASSWORD_ERROR };

  const parts = sourceUrlParts(url);
  if (!parts.ok || !parts.host.includes(".")) {
    if (when === "blur") {
      const problem = sourceUrlProblem(url);
      if (problem) return { action: "reject", error: problem };
    }
    return { action: "wait" };
  }
  const labels = parts.host.split(".").filter((label) => label !== "");
  if (when === "pause" && parts.path.length <= 1 && labels.length < 3) return { action: "wait" };
  const problem = sourceUrlProblem(url);
  if (problem) return { action: "reject", error: problem };
  return { action: "categorize", url };
}
