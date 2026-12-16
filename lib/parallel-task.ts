// POST /v1/tasks/runs. The API key stays in the x-api-key header.

import { assertProcessor, buildTaskBody } from "./categorize-task";

const API_ORIGIN = "https://api.parallel.ai";
const CREATE_URL = `${API_ORIGIN}/v1/tasks/runs`;
const RUN_ID_RE = /^trun_[A-Za-z0-9_-]{8,80}$/;

// /drafts/new stops at 300s, which is also the Vercel default. A result call
// used to block for 170s and, on 408, block again. base and then core could
// each do that. The function was killed before it could return, the browser
// fetch has no timeout of its own, and the form stayed on "Reading the page."
export const PAGE_MAX_DURATION_SECONDS = 300;
export const CREATE_TIMEOUT_MS = 15_000;
export const RESULT_TIMEOUT_SECONDS = 150;
export const RESULT_RECHECK_SECONDS = 15;
export const RESULT_ABORT_PADDING_SECONDS = 10;
export const HOT_ARTICLE_BUDGET_MS = 240_000;

// How long a wait may actually run. Zero means there is not enough of the
// page budget left to start it.
export function clipWaitMs(deadline: number, now: number, requestedMs: number): number {
  const left = deadline - now;
  if (requestedMs < 1_000 || left < 1_000) return 0;
  return Math.min(requestedMs, left);
}

export class ParallelTaskError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParallelTaskError";
  }
}

export function redactSecret(text: string, secret: string): string {
  if (secret.trim() === "") return text;
  return text.split(secret).join("[redacted]");
}

type TaskResponse = { status: number; body: string };

function assertTaskUrl(url: string, apiKey: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ParallelTaskError("task-url");
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "api.parallel.ai") {
    throw new ParallelTaskError("task-url");
  }
  if (apiKey !== "" && url.includes(apiKey)) {
    throw new ParallelTaskError("refusing to send the API key in the URL");
  }
}

function errorText(response: TaskResponse, apiKey: string): string {
  try {
    const payload = JSON.parse(response.body) as unknown;
    if (typeof payload === "object" && payload !== null) {
      const err = (payload as { error?: unknown }).error;
      if (typeof err === "object" && err !== null) {
        const message = (err as { message?: unknown }).message;
        if (typeof message === "string" && message.trim() !== "") {
          return redactSecret(message.trim(), apiKey).slice(0, 300);
        }
      }
    }
  } catch {
    return `task-http-${response.status}`;
  }
  return `task-http-${response.status}`;
}

async function send(
  method: "GET" | "POST",
  url: string,
  body: string | null,
  apiKey: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<TaskResponse> {
  assertTaskUrl(url, apiKey);
  if (apiKey.trim() === "") throw new ParallelTaskError("PARALLEL_API_KEY is not set");
  if (body !== null && body.includes(apiKey)) {
    throw new ParallelTaskError("refusing to send the API key in the body");
  }
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method,
      redirect: "manual",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
      },
      body: body === null ? undefined : body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (isTimeout(error)) throw new ParallelTaskError("task-timeout");
    throw new ParallelTaskError("task-network");
  }
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    throw new ParallelTaskError("redirect");
  }
  return { status: response.status, body: await response.text() };
}

function requireSameProcessor(actual: unknown, expected: string) {
  if (actual !== expected || (actual !== "base" && actual !== "core")) {
    throw new ParallelTaskError("processor above core is refused");
  }
}

function isTimeout(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("name" in error)) return false;
  const name = (error as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}

function holdSeconds(deadline: number, capSeconds: number, paddingSeconds: number): number {
  const room = clipWaitMs(deadline, Date.now(), (capSeconds + paddingSeconds) * 1000);
  const hold = Math.floor(room / 1000) - paddingSeconds;
  if (hold < 1) return 0;
  return Math.min(capSeconds, hold);
}

function abortMs(deadline: number, hold: number, paddingSeconds: number): number {
  return clipWaitMs(deadline, Date.now(), (hold + paddingSeconds) * 1000);
}

export async function completeParallelTask(input: {
  processor: string;
  url: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
  deadline?: number;
  resultTimeoutSeconds?: number;
  abortPaddingSeconds?: number;
  createTimeoutMs?: number;
}): Promise<unknown> {
  const processor = assertProcessor(input.processor);
  const apiKey = input.apiKey;
  if (apiKey.trim() === "") throw new ParallelTaskError("PARALLEL_API_KEY is not set");
  const fetchImpl = input.fetchImpl ?? fetch;
  const deadline = input.deadline ?? Date.now() + HOT_ARTICLE_BUDGET_MS;
  const padding = input.abortPaddingSeconds ?? RESULT_ABORT_PADDING_SECONDS;
  const createMs = clipWaitMs(deadline, Date.now(), input.createTimeoutMs ?? CREATE_TIMEOUT_MS);
  if (createMs === 0) throw new ParallelTaskError("task-timeout");
  const encoded = JSON.stringify(buildTaskBody(processor, input.url));
  const created = await send("POST", CREATE_URL, encoded, apiKey, createMs, fetchImpl);
  if (created.status !== 200 && created.status !== 202) {
    throw new ParallelTaskError(errorText(created, apiKey));
  }
  let payload: unknown;
  try {
    payload = JSON.parse(created.body) as unknown;
  } catch {
    throw new ParallelTaskError("task-output");
  }
  if (typeof payload !== "object" || payload === null) throw new ParallelTaskError("task-output");
  const createdRecord = payload as Record<string, unknown>;
  requireSameProcessor(createdRecord.processor, processor);
  const runId = createdRecord.run_id;
  if (typeof runId !== "string" || !RUN_ID_RE.test(runId)) {
    throw new ParallelTaskError("task-run-id");
  }
  const resultUrl = (seconds: number) =>
    `${API_ORIGIN}/v1/tasks/runs/${runId}/result?timeout=${seconds}`;
  const firstHold = holdSeconds(deadline, input.resultTimeoutSeconds ?? RESULT_TIMEOUT_SECONDS, padding);
  if (firstHold === 0) throw new ParallelTaskError("task-timeout");
  let result = await send(
    "GET",
    resultUrl(firstHold),
    null,
    apiKey,
    abortMs(deadline, firstHold, padding),
    fetchImpl,
  );
  if (result.status === 408) {
    const recheck = holdSeconds(deadline, RESULT_RECHECK_SECONDS, padding);
    if (recheck === 0) throw new ParallelTaskError("task-timeout");
    result = await send(
      "GET",
      resultUrl(recheck),
      null,
      apiKey,
      abortMs(deadline, recheck, padding),
      fetchImpl,
    );
  }
  if (result.status === 408) throw new ParallelTaskError("task-timeout");
  if (result.status !== 200) throw new ParallelTaskError(errorText(result, apiKey));
  let body: unknown;
  try {
    body = JSON.parse(result.body) as unknown;
  } catch {
    throw new ParallelTaskError("task-output");
  }
  if (typeof body !== "object" || body === null) throw new ParallelTaskError("task-output");
  const record = body as Record<string, unknown>;
  const run = record.run;
  if (typeof run !== "object" || run === null) throw new ParallelTaskError("task-output");
  requireSameProcessor((run as Record<string, unknown>).processor, processor);
  const output = record.output;
  if (typeof output !== "object" || output === null) throw new ParallelTaskError("task-output");
  const outputRecord = output as Record<string, unknown>;
  if (outputRecord.type !== "json") throw new ParallelTaskError("task-output");
  if (typeof outputRecord.content !== "object" || outputRecord.content === null) {
    throw new ParallelTaskError("task-output");
  }
  return outputRecord.content;
}
