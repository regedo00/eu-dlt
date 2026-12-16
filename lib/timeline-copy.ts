// What happened on the public timeline. The title is the claim's first sentence,
// kept whole and starting with a capital. The description is the next sentence
// only. When that sentence is the title again, the description is blank.

const SENTENCE_BOUNDARY = /(?<=[.!?])\s+(?=[A-Z])/;

export type TimelineClaimText = {
  title: string;
  description: string;
};

function collapse(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function capitalizeSentence(text: string): string {
  const index = text.search(/[A-Za-z]/);
  if (index < 0) return text;
  const letter = text[index] ?? "";
  if (letter === letter.toUpperCase()) return text;
  return text.slice(0, index) + letter.toUpperCase() + text.slice(index + 1);
}

function sentenceKey(text: string): string {
  return collapse(text).replace(/[.!?]+$/g, "").toLowerCase();
}

export function timelineClaimText(body: string): TimelineClaimText {
  const cleaned = collapse(body);
  if (cleaned === "") return { title: "", description: "" };
  const sentences = cleaned
    .split(SENTENCE_BOUNDARY)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const title = capitalizeSentence(sentences[0] ?? "");
  const next = capitalizeSentence(sentences[1] ?? "");
  if (next === "" || sentenceKey(title) === sentenceKey(next)) return { title, description: "" };
  return { title, description: next };
}
