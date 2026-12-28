import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ISSUES_URL, REPO_URL } from "../lib/site";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("the entity page has no loading boundary above it", () => {
  assert.equal(existsSync(join(root, "app/loading.tsx")), false);
  assert.equal(existsSync(join(root, "app/entity/loading.tsx")), false);
  assert.equal(existsSync(join(root, "app/entity/[id]/loading.tsx")), false);
  for (const file of [
    "app/(public)/loading.tsx",
    "app/(public)/map/loading.tsx",
    "app/drafts/loading.tsx",
    "app/confirmed/loading.tsx",
    "app/submissions/loading.tsx",
    "app/admins/loading.tsx",
    "app/login/loading.tsx",
  ]) {
    assert.equal(existsSync(join(root, file)), true, file);
  }
  const page = readFileSync(join(root, "app/entity/[id]/page.tsx"), "utf8");
  assert.equal(page.includes("Suspense"), false);
  assert.equal(page.includes("None."), false);
  assert.match(page, /notes\.length > 0 \? \([\s\S]*copy\.notesCount/);
});

test("the about page opens with why it exists, then a short guide", () => {
  const page = readFileSync(join(root, "app/(public)/about/page.tsx"), "utf8");
  const catalog = JSON.parse(readFileSync(join(root, "messages/en.json"), "utf8")) as {
    about: Record<string, unknown>;
    footer: { legal: string };
  };
  assert.match(page, /copy\.whyBody/);
  assert.match(page, /copy\.whoBody/);
  assert.match(page, /copy\.guideTitle/);
  assert.equal(page.includes("legalTitle"), false);
  assert.equal(page.includes("legalBody"), false);
  assert.equal(catalog.about.legalTitle, undefined);
  assert.equal(catalog.about.heading, "Why this exists");
  assert.equal(
    catalog.about.whyBody,
    "EU-DLT is one place for regulation and information on DLT based finance in Europe. It has started as a personal research project, and now it is published for anyone following the field, including regulators, compliance professionals, issuers, investors and operators.",
  );
  assert.equal(catalog.about.whoBody, "The project is not-for-profit and open source.");
  assert.equal(Array.isArray(catalog.about.guideItems), true);
  assert.equal((catalog.about.guideItems as { label: string }[])[0]?.label, "The weekly search");
  assert.equal((catalog.about.guideItems as { label: string }[])[3]?.label, "EU-DLT for AI");
  assert.equal((catalog.about.guideItems as unknown[]).length, 4);
  assert.equal(catalog.footer.legal, "Not legal advice");
  assert.match(page, /copy\.contributingTitle/);
  const ways = catalog.about.contributingItems as { label: string; href?: string }[];
  assert.deepEqual(
    ways.map((item) => item.label),
    ["Spread the word", "Report bugs", "Upgrade the project"],
  );
  assert.equal(ways[1]?.href, ISSUES_URL);
  assert.equal(ways[2]?.href, REPO_URL);
  assert.match(page, /copy\.contactTitle/);
  assert.ok(page.indexOf("copy.contributingTitle") < page.indexOf("copy.contactTitle"));
  assert.equal(catalog.about.contactItems, undefined);
  assert.equal(catalog.about.contactBefore, "Write to ");
  assert.equal(catalog.about.contactEmail, "hello@eu-dlt.com");
  assert.equal(catalog.about.contactAfter, " for questions or feedback.");
  assert.equal(catalog.about.contactPrivacy, "Privacy policy");
  assert.match(page, /mailto:\$\{copy\.contactEmail\}/);
  assert.match(page, /href="\/privacy"/);
  assert.match(page, /copy\.contactPrivacy/);
});

test("the privacy page matches the about layout and documents the live stack", () => {
  const page = readFileSync(join(root, "app/(public)/privacy/page.tsx"), "utf8");
  const catalog = JSON.parse(readFileSync(join(root, "messages/en.json"), "utf8")) as {
    privacy: Record<string, string>;
    seo: Record<string, string>;
    nav: Record<string, string>;
  };
  assert.match(page, /publicPageMetadata/);
  assert.match(page, /path: "\/privacy"/);
  assert.match(page, /PRIVACY_TITLE/);
  assert.match(page, /PRIVACY_DESCRIPTION/);
  assert.match(page, /messages\(\)\.privacy/);
  assert.match(page, /lg:grid-cols-\[12rem_minmax\(0,1fr\)\]/);
  assert.match(page, /break-words/);
  assert.match(page, /<h2 className="min-w-0 font-mono/);
  assert.match(page, /first:pt-0/);
  assert.match(page, /<ul className="max-w-3xl min-w-0">/);
  assert.equal(page.includes("font-display text-[clamp(32px,3.4vw,48px)]"), false);
  assert.equal(catalog.nav.privacy, "Privacy");
  assert.equal(catalog.seo.privacyTitle, "Privacy · DLT in Europe");
  assert.equal(catalog.privacy.updated, "Last updated: December 28, 2026");
  assert.equal(catalog.privacy.controllerLinkHref, "mailto:hello@eu-dlt.com");
  assert.equal(catalog.privacy.controllerLinkLabel, "email hello@eu-dlt.com.");
  assert.match(catalog.privacy.websiteBody, /advertising trackers/);
  assert.match(catalog.privacy.mcpBody, /salted SHA-256/);
  assert.match(catalog.privacy.submissionsBody, /optional note/);
  assert.equal(catalog.privacy.submissionsBody.includes("optional contact"), false);
  assert.match(catalog.privacy.adminBody, /Supabase Auth/);
  assert.match(catalog.privacy.infrastructureBody, /Vercel/);
  assert.equal(catalog.privacy.rightsLinkHref, "mailto:hello@eu-dlt.com");
});
