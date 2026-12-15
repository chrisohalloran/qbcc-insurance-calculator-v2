import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import PremiumTablePage from "../app/premium-table/page";
import PremiumTableJsonLdSlot from "../app/@jsonld/premium-table/page";
import YearlyPremiumTablePage from "../app/premium-table/[year]/page";
import { OfficialYearPremiumTable } from "../components/official-year-premium-table";
import sitemap from "../app/sitemap";
import {
  getOfficialYearSitemapEntries,
  PREMIUM_TABLE_2027_NOTE,
  PREMIUM_TABLE_COLUMNS,
  PREMIUM_TABLE_FAQS,
  PREMIUM_TABLE_H1,
  PREMIUM_TABLE_INTRO,
} from "../lib/premium-table-agent";
import {
  QBCC_SOURCE,
  RATE_TABLES,
  type RateTableEntry,
} from "../lib/quote";

function visibleText(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function jsonLdBlocks(html: string): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  for (const match of html.matchAll(
    /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    blocks.push(JSON.parse(match[1]) as Record<string, unknown>);
  }
  return blocks;
}

test("AC99.13–99.15 & 2027 note: /premium-table emits one JSON-LD @graph (WebSite, FAQPage, Dataset) matching visible text", () => {
  const html = `${renderToStaticMarkup(PremiumTableJsonLdSlot())}${renderToStaticMarkup(PremiumTablePage())}`;
  const text = visibleText(html);

  // Moneypenny 2027 note present
  assert.ok(text.includes(PREMIUM_TABLE_2027_NOTE));

  const blocks = jsonLdBlocks(html);
  assert.equal(blocks.length, 1);
  const graph = blocks[0]["@graph"] as Array<Record<string, unknown>>;
  assert.equal(graph.length, 3);
  assert.deepEqual(
    graph.map((node) => node["@type"]),
    ["WebSite", "FAQPage", "Dataset"],
  );

  // AC99.14: FAQPage has only the 4 real question headings and matches visible text
  const faqPage = graph[1];
  const mainEntity = faqPage.mainEntity as Array<Record<string, unknown>>;
  assert.equal(mainEntity.length, 4);
  for (const [idx, faq] of PREMIUM_TABLE_FAQS.entries()) {
    const q = mainEntity[idx];
    const a = q.acceptedAnswer as Record<string, unknown>;
    assert.equal(q.name, faq.question);
    assert.equal(a.text, faq.answer);
    assert.ok(text.includes(faq.question), `missing question in HTML: ${faq.question}`);
    assert.ok(text.includes(faq.answer), `missing answer in HTML: ${faq.answer}`);
  }
  assert.ok(
    !mainEntity.some((item) =>
      String(item.name).includes("Multiple dwellings and eligibility"),
    ),
  );

  // AC99.15: Dataset uses only facts on the page or named constants; no license/distribution/temporalCoverage/price
  const dataset = graph[2];
  assert.equal(dataset.name, PREMIUM_TABLE_H1);
  assert.equal(dataset.description, PREMIUM_TABLE_INTRO);
  assert.equal(
    dataset.url,
    "https://www.qbccinsurancecalculator.com.au/premium-table",
  );
  assert.equal(dataset.isBasedOn, QBCC_SOURCE);
  assert.equal(dataset.dateModified, "2026-09-13");
  assert.equal(dataset.spatialCoverage, "Queensland, Australia");
  assert.equal(dataset.isAccessibleForFree, true);
  assert.deepEqual(dataset.variableMeasured, [...PREMIUM_TABLE_COLUMNS]);
  for (const heading of PREMIUM_TABLE_COLUMNS) {
    assert.ok(text.includes(heading), `missing column heading: ${heading}`);
  }
  assert.equal("license" in dataset, false);
  assert.equal("distribution" in dataset, false);
  assert.equal("temporalCoverage" in dataset, false);
  assert.equal("price" in dataset, false);
});

test("AC99.17–99.19: RATE_TABLES metadata guard, /premium-table/2027 404 & absent from sitemap, and official fixture rendering", async () => {
  assert.equal(RATE_TABLES.length, 1);
  assert.equal(RATE_TABLES[0].effectiveFrom, "2020-07-01");
  assert.equal(RATE_TABLES[0].status, "official");

  for (const entry of RATE_TABLES) {
    for (const workType of ["new-construction", "renovation"] as const) {
      assert.match(entry.sourceUrls[workType], /^https:\/\//);
      assert.match(entry.retrievedOn[workType], /^\d{4}-\d{2}-\d{2}$/);
      assert.match(entry.sha256[workType], /^[a-f0-9]{64}$/);
    }
  }

  // /premium-table/2027 triggers Next.js notFound()
  await assert.rejects(
    async () =>
      YearlyPremiumTablePage({ params: Promise.resolve({ year: "2027" }) }),
    (err: unknown) =>
      typeof err === "object" &&
      err !== null &&
      "digest" in err &&
      String((err as { digest: unknown }).digest).includes("NEXT_HTTP_ERROR_FALLBACK;404"),
  );

  // /premium-table/2027 is absent from sitemap today
  const entries = await sitemap();
  assert.ok(
    !entries.some((entry) => entry.url.includes("/premium-table/2027")),
  );

  // With a test-only official 2027 fixture, sitemap includes it and renderer uses fixture data only
  const fixture2027: RateTableEntry = {
    effectiveFrom: "2027-07-01",
    effectiveDate: "1 July 2027",
    status: "official",
    sourceUrls: {
      "new-construction": "https://www.qbcc.qld.gov.au/example-2027-new.pdf",
      renovation: "https://www.qbcc.qld.gov.au/example-2027-alt.pdf",
    },
    retrievedOn: {
      "new-construction": "2027-07-02",
      renovation: "2027-07-02",
    },
    sha256: {
      "new-construction": "a".repeat(64),
      renovation: "b".repeat(64),
    },
    tables: {
      "new-construction": [{ value: 3300, premium: 201.5 }],
      renovation: [{ value: 3300, premium: 215.75 }],
    },
  };

  const fixtureSitemap = getOfficialYearSitemapEntries([
    ...RATE_TABLES,
    fixture2027,
  ]);
  assert.ok(
    fixtureSitemap.some(
      (entry) =>
        entry.url === "https://www.qbccinsurancecalculator.com.au/premium-table/2027",
    ),
  );

  const fixtureHtml = renderToStaticMarkup(
    OfficialYearPremiumTable({ year: 2027, entry: fixture2027 }),
  );
  assert.match(fixtureHtml, /\$201\.50/);
  assert.match(fixtureHtml, /\$215\.75/);
  const fixtureBlocks = jsonLdBlocks(fixtureHtml);
  const fixtureGraph = fixtureBlocks[0]["@graph"] as Array<
    Record<string, unknown>
  >;
  assert.equal(fixtureGraph[2].dateModified, "2027-07-02");
});
