import assert from "node:assert/strict";
import test from "node:test";
import nextConfig, { securityHeaders } from "../next.config";

const PRODUCTION_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";

const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
  "Content-Security-Policy": PRODUCTION_CSP,
};

function asMap(rules: ReturnType<typeof securityHeaders>) {
  assert.equal(rules.length, 1);
  const rule = rules[0];
  assert.ok(rule);
  assert.equal(rule.source, "/:path*");
  assert.deepEqual(
    rule.headers.map((header) => header.key),
    Object.keys(HEADERS),
  );
  return Object.fromEntries(rule.headers.map((header) => [header.key, header.value]));
}

test("headers() sends the six security headers on every path", async () => {
  const load = nextConfig.headers;
  assert.ok(load, "nextConfig.headers must be defined");
  const env = process.env as Record<string, string | undefined>;
  const previous = env.NODE_ENV;
  try {
    env.NODE_ENV = "production";
    const rules = await load();
    assert.deepEqual(asMap(rules), HEADERS);
    assert.deepEqual(asMap(securityHeaders("production")), HEADERS);
    assert.deepEqual(asMap(securityHeaders("test")), HEADERS);

    const csp = HEADERS["Content-Security-Policy"];
    assert.equal(csp.includes("'unsafe-eval'"), false);
    assert.equal(/https?:\/\//.test(csp), false);
    assert.equal(csp.includes("frame-ancestors 'none'"), true);
    assert.equal(csp.includes("object-src 'none'"), true);

    env.NODE_ENV = "development";
    const devRules = await load();
    const devCsp = asMap(devRules)["Content-Security-Policy"];
    assert.equal(
      devCsp,
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://va.vercel-scripts.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://va.vercel-scripts.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
    );
    assert.equal(devCsp, asMap(securityHeaders("development"))["Content-Security-Policy"]);
  } finally {
    if (previous === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = previous;
  }
});
