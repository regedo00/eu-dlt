/**
 * JSON-RPC bodies for the MCP endpoint.
 * The MCP spec treats tools/call arguments as optional. The SDK rejects a
 * missing arguments field, so a call that omits it is given an empty object.
 * Messages that already have arguments, and every other method, stay as they are.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fillOmittedArguments(message: unknown): unknown {
  if (!isRecord(message) || message.method !== "tools/call") return message;
  if (!isRecord(message.params) || message.params.arguments !== undefined) return message;
  return {
    ...message,
    params: { ...message.params, arguments: {} },
  };
}

/** Normalize one JSON-RPC message or a batch array. */
export function normalizeToolCallArguments(body: unknown): unknown {
  if (Array.isArray(body)) return body.map(fillOmittedArguments);
  return fillOmittedArguments(body);
}
