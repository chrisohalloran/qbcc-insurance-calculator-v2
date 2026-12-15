import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";

export const NEW_HOME_PDF_URL =
  "https://www.qbcc.qld.gov.au/sites/default/files/documents/hwi-premium-table-2701-new-home-construction.pdf";
export const ALTERATIONS_PDF_URL =
  "https://www.qbcc.qld.gov.au/sites/default/files/documents/hwi-premium-table-2701-alterations.pdf";

export interface ExtractedPdfTable {
  rows: Array<{ value: number; premium: number }>;
  effectiveDateText: string;
  sha256: string;
}

export function extractPdfPageTexts(pdfBuffer: Buffer): {
  pageCount: number;
  page1Text: string;
  visibleBlocks: string[];
} {
  const str = pdfBuffer.toString("latin1");
  const objs = new Map<number, { start: number; end: number }>();
  const objRe = /(\d+)\s+(\d+)\s+obj\b/g;
  let match: RegExpExecArray | null;
  while ((match = objRe.exec(str)) !== null) {
    const end = str.indexOf("endobj", match.index);
    if (end !== -1) {
      objs.set(Number(match[1]), { start: match.index, end: end + 6 });
    }
  }

  const getStreamText = (id: number): string => {
    const obj = objs.get(id);
    if (!obj) return "";
    const slice = str.slice(obj.start, obj.end);
    const streamPos = slice.indexOf("stream");
    if (streamPos === -1) return "";
    let dataStart = obj.start + streamPos + 6;
    if (str[dataStart] === "\r" && str[dataStart + 1] === "\n") dataStart += 2;
    else if (str[dataStart] === "\n") dataStart += 1;
    const endPos = str.indexOf("endstream", dataStart);
    if (endPos === -1) return "";
    const raw = pdfBuffer.subarray(dataStart, endPos);
    try {
      return inflateSync(raw).toString("latin1");
    } catch {
      return raw.toString("latin1");
    }
  };

  const visibleBlocks: string[] = [];
  let page1Text = "";
  let pageCount = 0;

  for (const [, obj] of objs) {
    const header = str.slice(obj.start, Math.min(obj.end, obj.start + 1500));
    if (!/\/Type\s*\/Page\b(?!s)/.test(header)) continue;
    pageCount++;

    const single = header.match(/\/Contents\s+(\d+)\s+0\s+R/);
    const arr = header.match(/\/Contents\s*\[([^\]]+)\]/);
    const contentIds = single
      ? [Number(single[1])]
      : arr
        ? [...arr[1].matchAll(/(\d+)\s+0\s+R/g)].map((m) => Number(m[1]))
        : [];

    const combined = contentIds.map(getStreamText).join("\n");
    const btMatches = combined.match(/BT[\s\S]*?ET/g) ?? [];
    const pageBlocks: string[] = [];

    for (const bt of btMatches) {
      // Skip text boxes positioned outside the A4 page MediaBox (0 0 595.276 841.89),
      // such as clipped pasteboard blocks left outside the page crop in the PDF.
      const tmMatch = bt.match(
        /[\d.-]+\s+[\d.-]+\s+[\d.-]+\s+[\d.-]+\s+([\d.-]+)\s+([\d.-]+)\s+Tm/,
      );
      if (tmMatch) {
        const x = Number(tmMatch[1]);
        const y = Number(tmMatch[2]);
        if (x < 0 || x > 596 || y < 0 || y > 843) continue;
      }

      const tokens: string[] = [];
      const tokenRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj|\[([\s\S]*?)\]\s*TJ/g;
      let tokenMatch: RegExpExecArray | null;
      while ((tokenMatch = tokenRe.exec(bt)) !== null) {
        if (tokenMatch[1] !== undefined) {
          tokens.push(
            tokenMatch[1]
              .replace(/\\([()\\])/g, "$1")
              .replace(/\\[0-7]{3}/g, " "),
          );
        } else if (tokenMatch[2] !== undefined) {
          const parts: string[] = [];
          for (const inner of tokenMatch[2].matchAll(
            /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g,
          )) {
            parts.push(
              inner[1]
                .replace(/\\([()\\])/g, "$1")
                .replace(/\\[0-7]{3}/g, " "),
            );
          }
          tokens.push(parts.join(""));
        }
      }
      const block = tokens.join(" ");
      pageBlocks.push(block);
      visibleBlocks.push(block);
    }

    const joinedPage = pageBlocks.join(" ");
    if (/PAGE\s+1\s+OF\s+\d+/i.test(joinedPage)) {
      page1Text = joinedPage;
    }
  }

  return { pageCount, page1Text, visibleBlocks };
}

export function parseQbccPdf(pdfBuffer: Buffer): ExtractedPdfTable {
  const sha256 = createHash("sha256").update(pdfBuffer).digest("hex");
  const { page1Text, visibleBlocks } = extractPdfPageTexts(pdfBuffer);

  const effectiveMatch = page1Text.match(
    /EFFECTIVE\s+(\d{1,2}\s+[A-Z]+\s+\d{4})/i,
  );
  if (!effectiveMatch) {
    throw new Error("Could not find EFFECTIVE <date> notice on page 1 of PDF.");
  }

  const rows = new Map<number, number>();
  for (const block of visibleBlocks) {
    for (const pair of block.matchAll(
      /\b(\d{1,3}(?:,\d{3})+)\s+(\d{1,3}(?:,\d{3})*\.\d{2})\b/g,
    )) {
      const value = Number(pair[1].replace(/,/g, ""));
      const premium = Number(pair[2].replace(/,/g, ""));
      if (
        value === 3300 ||
        (value >= 4000 && value <= 3_000_000 && value % 1000 === 0)
      ) {
        const existing = rows.get(value);
        if (existing !== undefined && existing !== premium) {
          throw new Error(
            `Conflicting premium for $${value}: ${existing} vs ${premium}`,
          );
        }
        rows.set(value, premium);
      }
    }
  }

  const expectedValues = [3300];
  for (let v = 4000; v <= 3_000_000; v += 1000) {
    expectedValues.push(v);
  }

  const missing = expectedValues.filter((v) => !rows.has(v));
  if (missing.length > 0) {
    throw new Error(
      `Missing ${missing.length} table rows (first: ${missing.slice(0, 5).join(", ")})`,
    );
  }

  const sortedRows = expectedValues.map((value) => ({
    value,
    premium: rows.get(value)!,
  }));

  for (let i = 1; i < sortedRows.length; i++) {
    if (sortedRows[i].premium < sortedRows[i - 1].premium) {
      throw new Error(
        `Non-monotonic premium at $${sortedRows[i].value}: ${sortedRows[i].premium} < ${sortedRows[i - 1].premium}`,
      );
    }
  }

  return {
    rows: sortedRows,
    effectiveDateText: effectiveMatch[1]
      .toLowerCase()
      .replace(/\b[a-z]/g, (c) => c.toUpperCase()),
    sha256,
  };
}

async function loadPdfBuffer(url: string, localPath?: string): Promise<Buffer> {
  if (localPath) {
    return readFileSync(localPath);
  }
  const response = await fetch(url, {
    headers: { "User-Agent": "QBCCInsuranceCalculator-TableSync/1.0" },
    redirect: "follow",
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

function formatRows(rows: Array<{ value: number; premium: number }>): string {
  return rows
    .map((row) => `  { value: ${row.value}, premium: ${row.premium} },`)
    .join("\n");
}

async function main() {
  const args = process.argv.slice(2);
  const getArg = (flag: string) => {
    const idx = args.indexOf(flag);
    return idx !== -1 ? args[idx + 1] : undefined;
  };

  const newHomePath = getArg("--new-home-pdf");
  const alterationsPath = getArg("--alterations-pdf");
  const retrievedOn =
    getArg("--retrieved-on") ?? new Date().toISOString().slice(0, 10);

  const [newHomeBuf, alterationsBuf] = await Promise.all([
    loadPdfBuffer(NEW_HOME_PDF_URL, newHomePath),
    loadPdfBuffer(ALTERATIONS_PDF_URL, alterationsPath),
  ]);

  const newHome = parseQbccPdf(newHomeBuf);
  const alterations = parseQbccPdf(alterationsBuf);

  if (newHome.effectiveDateText !== alterations.effectiveDateText) {
    throw new Error(
      `Effective dates differ: ${newHome.effectiveDateText} vs ${alterations.effectiveDateText}`,
    );
  }

  const output = `// Generated by scripts/sync-qbcc-tables.ts from official QBCC PDFs.
// Do not edit table rows by hand.

export interface PremiumTableRow {
  readonly value: number;
  readonly premium: number;
}

export interface PremiumTableSourceMetadata {
  readonly sourceUrl: string;
  readonly retrievedOn: string;
  readonly sha256: string;
  readonly effectiveDate: string;
  readonly effectiveFrom: string;
}

export const QBCC_TABLE_EFFECTIVE_DATE = ${JSON.stringify(newHome.effectiveDateText)} as const;
export const QBCC_TABLE_EFFECTIVE_FROM = "2020-07-01" as const;

export const QBCC_TABLE_METADATA = {
  "new-construction": {
    sourceUrl: ${JSON.stringify(NEW_HOME_PDF_URL)},
    retrievedOn: ${JSON.stringify(retrievedOn)},
    sha256: ${JSON.stringify(newHome.sha256)},
    effectiveDate: QBCC_TABLE_EFFECTIVE_DATE,
    effectiveFrom: QBCC_TABLE_EFFECTIVE_FROM,
  },
  renovation: {
    sourceUrl: ${JSON.stringify(ALTERATIONS_PDF_URL)},
    retrievedOn: ${JSON.stringify(retrievedOn)},
    sha256: ${JSON.stringify(alterations.sha256)},
    effectiveDate: QBCC_TABLE_EFFECTIVE_DATE,
    effectiveFrom: QBCC_TABLE_EFFECTIVE_FROM,
  },
} as const satisfies Record<
  "new-construction" | "renovation",
  PremiumTableSourceMetadata
>;

export const NEW_HOME_PREMIUM_TABLE: readonly PremiumTableRow[] = [
${formatRows(newHome.rows)}
];

export const ALTERATIONS_PREMIUM_TABLE: readonly PremiumTableRow[] = [
${formatRows(alterations.rows)}
];
`;

  const outPath = path.resolve(process.cwd(), "lib/qbcc-tables.ts");
  writeFileSync(outPath, output, "utf8");
  console.log(
    `Wrote ${outPath}: ${newHome.rows.length} new-home rows (sha256 ${newHome.sha256.slice(0, 12)}...), ${alterations.rows.length} alterations rows (sha256 ${alterations.sha256.slice(0, 12)}...).`,
  );
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join("scripts", "sync-qbcc-tables.ts"));

if (isDirectRun) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
