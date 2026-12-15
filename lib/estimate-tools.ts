import {
  calculateQuote,
  currency,
  getOfficialRateTable,
  MAX_VALUE,
  QBCC_SOURCE,
  QLEAVE_SOURCE,
  quotePath,
  RATE_REVIEWED,
  RATE_VERSION,
  SITE_URL,
  type Quote,
  type QuoteInput,
  type RateTableEntry,
  type WorkType,
} from "./quote";
import { MAX_UNITS, MIN_INSURABLE_VALUE } from "./validation";

export const TABLE_MIN_VALUE = 3300;
export const TABLE_MAX_VALUE = 3_000_000;
export const TABLE_OVER_MAX_RATE_PER_THOUSAND = 3.2;
export const TABLE_LOOKUP_DEFAULT_LIMIT = 25;
export const TABLE_LOOKUP_MAX_LIMIT = 100;
export const PREMIUM_TABLE_URL = `${SITE_URL}/premium-table`;

export const ESTIMATE_ASSUMPTIONS =
  "Estimate only. Equal value per dwelling; confirm notional pricing eligibility. No insurance purchased.";

export const ESTIMATE_TOOL_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    workType: {
      type: "string",
      enum: ["new-construction", "renovation"],
      description:
        "Type of Queensland residential building work: 'new-construction' for a new home or dwelling, or 'renovation' for alterations, additions, repairs, pools, or related roofed buildings.",
    },
    insurableValue: {
      type: "number",
      minimum: 0,
      maximum: MAX_VALUE,
      description: "QBCC insurable value in AUD including GST",
    },
    units: {
      type: "integer",
      minimum: 1,
      maximum: MAX_UNITS,
      default: 1,
      description:
        "Number of dwellings/units (integer 1 to 1000, default 1). Multiple dwellings assume equal values and notional pricing eligibility.",
    },
    qleaveCostExGst: {
      type: "number",
      minimum: 0,
      maximum: MAX_VALUE,
      description:
        "Optional total QLeave cost of work in AUD excluding GST. Defaults to insurable value divided by 1.1.",
    },
  },
  required: ["workType", "insurableValue", "units"],
} as const;

export const PREMIUM_TABLE_LOOKUP_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    table: {
      type: "string",
      enum: ["new-construction", "renovation"],
      description:
        "Official QBCC premium table: 'new-construction' (new home construction) or 'renovation' (alterations, additions, repairs).",
    },
    insurableValue: {
      type: "number",
      minimum: TABLE_MIN_VALUE,
      maximum: TABLE_MAX_VALUE,
      description:
        "Look up the matching official row for this insurable value (AUD incl. GST) plus the adjacent rows either side. Mutually exclusive with fromValue/toValue.",
    },
    fromValue: {
      type: "number",
      minimum: TABLE_MIN_VALUE,
      maximum: TABLE_MAX_VALUE,
      description: "Start of range (AUD incl. GST, inclusive) for range lookup.",
    },
    toValue: {
      type: "number",
      minimum: TABLE_MIN_VALUE,
      maximum: TABLE_MAX_VALUE,
      description: "End of range (AUD incl. GST, inclusive) for range lookup.",
    },
    limit: {
      type: "integer",
      minimum: 1,
      maximum: TABLE_LOOKUP_MAX_LIMIT,
      default: TABLE_LOOKUP_DEFAULT_LIMIT,
      description: `Maximum number of rows to return for range lookups (default ${TABLE_LOOKUP_DEFAULT_LIMIT}, max ${TABLE_LOOKUP_MAX_LIMIT}).`,
    },
  },
  required: ["table"],
} as const;

export interface EstimateTableRowInfo {
  table: WorkType;
  tableLabel: string;
  insurableValueUpTo: number;
  premium: number;
  note?: string;
}

export interface EstimateToolResult extends Quote {
  ratesReviewed: string;
  qbccEffective: string;
  tableRow: EstimateTableRowInfo | null;
  eligibilityNote?: string;
  canonicalUrl: string;
  shareUrl: string;
  tableUrl: string;
  openUrl: string;
  sources: [string, string];
  assumptions: string;
}

export interface PremiumTableLookupInput {
  table: WorkType;
  insurableValue?: number;
  fromValue?: number;
  toValue?: number;
  limit?: number;
}

export interface PremiumTableLookupResult {
  table: WorkType;
  tableLabel: string;
  qbccEffective: string;
  sourceUrl: string;
  rateVersion: string;
  tableUrl: string;
  rows: Array<{ insurableValueUpTo: number; premium: number }>;
  totalMatchingRows: number;
  truncated: boolean;
}

export function tableLabelFor(workType: WorkType): string {
  return workType === "new-construction"
    ? "New home construction"
    : "Renovations, alterations, additions and repairs";
}

function appendMcpUtm(urlString: string, campaign: string): string {
  const url = new URL(urlString);
  url.searchParams.set("utm_source", "mcp");
  url.searchParams.set("utm_medium", "agent");
  url.searchParams.set("utm_campaign", campaign);
  return url.toString();
}

function roundUpToBand(value: number): number {
  if (value <= TABLE_MIN_VALUE) return TABLE_MIN_VALUE;
  return value % 1000 > 0 ? Math.floor(value / 1000) * 1000 + 1000 : value;
}

function findMatchingTableRow(
  official: RateTableEntry,
  workType: WorkType,
  insurableValue: number,
  units: number,
): EstimateTableRowInfo | null {
  if (insurableValue <= MIN_INSURABLE_VALUE) {
    return null;
  }

  const rows = official.tables[workType];
  const perDwellingValue = insurableValue / units;
  const bandValue =
    perDwellingValue < TABLE_MIN_VALUE
      ? TABLE_MIN_VALUE
      : roundUpToBand(perDwellingValue);

  const label = tableLabelFor(workType);

  if (bandValue > TABLE_MAX_VALUE) {
    const topRow = rows[rows.length - 1];
    const baseNote = `Per-dwelling value exceeds $3,000,000: uses the $3,000,000 base row (${currency(topRow.premium)}) plus $3.20 for every $1,000 over $3,000,000.`;
    const unitsNote =
      units > 1
        ? ` Multiple dwellings: total premium is the per-dwelling premium multiplied by ${units} dwellings (notional pricing; eligibility not checked).`
        : "";
    return {
      table: workType,
      tableLabel: label,
      insurableValueUpTo: topRow.value,
      premium: topRow.premium,
      note: `${baseNote}${unitsNote}`,
    };
  }

  const index = bandValue === TABLE_MIN_VALUE ? 0 : bandValue / 1000 - 3;
  const row =
    rows[index]?.value === bandValue
      ? rows[index]
      : rows.find((entry) => entry.value === bandValue);

  if (!row) {
    throw new Error(`Missing official QBCC table row for $${bandValue}.`);
  }

  return {
    table: workType,
    tableLabel: label,
    insurableValueUpTo: row.value,
    premium: row.premium,
    ...(units > 1
      ? {
          note: `Per-dwelling row shown. Total premium is per-dwelling premium (${currency(row.premium)}) multiplied by ${units} dwellings (notional pricing; eligibility not checked).`,
        }
      : {}),
  };
}

export function buildEstimateResult(
  input: Omit<QuoteInput, "units"> & { units?: number },
  options?: {
    utmCampaign?: string;
    rateTable?: RateTableEntry;
  },
): EstimateToolResult {
  const official = options?.rateTable ?? getOfficialRateTable();
  const normalizedInput: QuoteInput = {
    workType: input.workType,
    insurableValue: input.insurableValue,
    units: input.units ?? 1,
    qleaveCostExGst: input.qleaveCostExGst,
  };
  const quote = calculateQuote(normalizedInput);
  const canonicalUrl = SITE_URL + quotePath(quote);
  const openUrl = appendMcpUtm(
    canonicalUrl,
    options?.utmCampaign ?? "premium_calculator",
  );
  const tableRow = findMatchingTableRow(
    official,
    quote.workType,
    quote.insurableValue,
    quote.units,
  );
  const eligibilityNote =
    quote.insurableValue <= MIN_INSURABLE_VALUE
      ? "No QBCC home warranty insurance premium applies for residential building work valued at $3,300 or less (including GST)."
      : undefined;

  return {
    ...quote,
    ratesReviewed: RATE_REVIEWED,
    qbccEffective: official.effectiveDate,
    tableRow,
    ...(eligibilityNote ? { eligibilityNote } : {}),
    canonicalUrl,
    shareUrl: canonicalUrl,
    tableUrl: PREMIUM_TABLE_URL,
    openUrl,
    sources: [QBCC_SOURCE, QLEAVE_SOURCE],
    assumptions: ESTIMATE_ASSUMPTIONS,
  };
}

export function formatEstimateText(result: EstimateToolResult): string {
  const lines = [
    `QBCC Home Warranty Insurance & QLeave Estimate (${tableLabelFor(result.workType)}, ${result.units} dwelling${result.units === 1 ? "" : "s"})`,
    `Insurable value (incl. GST): ${currency(result.insurableValue)}`,
  ];

  if (result.eligibilityNote) {
    lines.push(result.eligibilityNote);
  }

  lines.push(
    `QBCC premium: ${currency(result.premium)}`,
    `QLeave levy: ${currency(result.qleave)} (cost excl. GST: ${currency(result.qleaveBasis)})`,
    `Estimated total: ${currency(result.total)}`,
  );

  if (result.tableRow) {
    lines.push(
      `Official table row: ${result.tableRow.tableLabel}, up to ${currency(result.tableRow.insurableValueUpTo)} = ${currency(result.tableRow.premium)}${result.tableRow.note ? ` (${result.tableRow.note})` : ""}`,
    );
  }

  lines.push(
    `QBCC table effective ${result.qbccEffective} (rates reviewed ${result.ratesReviewed}, version ${result.rateVersion}).`,
    `Estimate page: ${result.openUrl}`,
    `Premium table: ${result.tableUrl}`,
    result.assumptions,
    "Independent estimator operated by Leva Solutions (not affiliated with QBCC). Confirm final figures with QBCC and QLeave.",
  );

  return lines.join("\n");
}

export function getRateMethodology(rateTable?: RateTableEntry) {
  const official = rateTable ?? getOfficialRateTable();
  return {
    rateVersion: RATE_VERSION,
    reviewed: RATE_REVIEWED,
    qbccEffective: official.effectiveDate,
    qleaveRate: 0.00575,
    qleaveThresholdExGst: 150000,
    sources: [QBCC_SOURCE, QLEAVE_SOURCE] as [string, string],
  };
}

const OUT_OF_RANGE_MESSAGE =
  "Insurable value must be within the official QBCC table range of $3,300 to $3,000,000. For values over $3,000,000, QBCC applies the $3,000,000 base premium plus $3.20 for every $1,000 (or part thereof) over $3,000,000 — use premium_calculator for values over $3,000,000.";

export function lookupPremiumTable(
  input: PremiumTableLookupInput,
  rateTable?: RateTableEntry,
): PremiumTableLookupResult {
  if (!["new-construction", "renovation"].includes(input.table)) {
    throw new Error(
      "Select a valid table: 'new-construction' or 'renovation'.",
    );
  }

  const official = rateTable ?? getOfficialRateTable();
  const tableRows = official.tables[input.table];
  const hasSingle = input.insurableValue !== undefined;
  const hasRange =
    input.fromValue !== undefined || input.toValue !== undefined;

  if (hasSingle && hasRange) {
    throw new Error(
      "Provide either insurableValue or fromValue/toValue, not both.",
    );
  }

  if (!hasSingle && !hasRange) {
    throw new Error(
      "Provide either insurableValue or a fromValue/toValue range.",
    );
  }

  if (hasSingle) {
    const val = input.insurableValue!;
    if (
      typeof val !== "number" ||
      !Number.isFinite(val) ||
      val < TABLE_MIN_VALUE ||
      val > TABLE_MAX_VALUE
    ) {
      throw new Error(OUT_OF_RANGE_MESSAGE);
    }

    const band = roundUpToBand(val);
    const index = band === TABLE_MIN_VALUE ? 0 : band / 1000 - 3;
    const start = Math.max(0, index - 1);
    const end = Math.min(tableRows.length - 1, index + 1);
    const slice = tableRows.slice(start, end + 1).map((row) => ({
      insurableValueUpTo: row.value,
      premium: row.premium,
    }));

    return {
      table: input.table,
      tableLabel: tableLabelFor(input.table),
      qbccEffective: official.effectiveDate,
      sourceUrl: official.sourceUrls[input.table],
      rateVersion: RATE_VERSION,
      tableUrl: PREMIUM_TABLE_URL,
      rows: slice,
      totalMatchingRows: slice.length,
      truncated: false,
    };
  }

  const from = input.fromValue ?? TABLE_MIN_VALUE;
  const to = input.toValue ?? TABLE_MAX_VALUE;
  const limit = input.limit ?? TABLE_LOOKUP_DEFAULT_LIMIT;

  if (
    typeof from !== "number" ||
    !Number.isFinite(from) ||
    typeof to !== "number" ||
    !Number.isFinite(to) ||
    from < TABLE_MIN_VALUE ||
    from > TABLE_MAX_VALUE ||
    to < TABLE_MIN_VALUE ||
    to > TABLE_MAX_VALUE
  ) {
    throw new Error(OUT_OF_RANGE_MESSAGE);
  }

  if (from > to) {
    throw new Error("fromValue must be less than or equal to toValue.");
  }

  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > TABLE_LOOKUP_MAX_LIMIT
  ) {
    throw new Error(
      `limit must be a whole number between 1 and ${TABLE_LOOKUP_MAX_LIMIT}.`,
    );
  }

  const matched = tableRows.filter(
    (row) => row.value >= from && row.value <= to,
  );
  const sliced = matched.slice(0, limit).map((row) => ({
    insurableValueUpTo: row.value,
    premium: row.premium,
  }));

  return {
    table: input.table,
    tableLabel: tableLabelFor(input.table),
    qbccEffective: official.effectiveDate,
    sourceUrl: official.sourceUrls[input.table],
    rateVersion: RATE_VERSION,
    tableUrl: PREMIUM_TABLE_URL,
    rows: sliced,
    totalMatchingRows: matched.length,
    truncated: matched.length > sliced.length,
  };
}
