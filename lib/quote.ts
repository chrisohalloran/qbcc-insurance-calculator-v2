import {
  ALTERATIONS_TABLE,
  NEW_HOME_TABLE,
  calculateQLDHomeWarrantyPremium,
  calculateMultipleDwellingsPremium,
  calculateQLDRenovationPremium,
  calculateMultipleUnitsPremium,
  type PremiumTableRow,
} from "./premium-calculator";
import {
  QBCC_TABLE_EFFECTIVE_DATE,
  QBCC_TABLE_EFFECTIVE_FROM,
  QBCC_TABLE_METADATA,
} from "./qbcc-tables";
import { MAX_UNITS, MIN_INSURABLE_VALUE } from "./validation";

export const SITE_URL = "https://www.qbccinsurancecalculator.com.au";
export const RATE_VERSION = "qbcc-2020-07-01-qleave-2026-09-13";
export const RATE_REVIEWED = "13 September 2026";
export const QBCC_SOURCE =
  "https://www.qbcc.qld.gov.au/running-your-business/home-warranty-insurance-obligations/take-out-home-warranty-cover";
export const QLEAVE_SOURCE =
  "https://www.qleave.qld.gov.au/building-and-construction/levy-payers/paying-the-levy/levy-calculator";
export const MAX_VALUE = 1_000_000_000;
export type WorkType = "new-construction" | "renovation";

export interface RateTableEntry {
  readonly effectiveFrom: string;
  readonly effectiveDate: string;
  readonly status: "draft" | "official";
  readonly sourceUrls: Readonly<Record<WorkType, string>>;
  readonly retrievedOn: Readonly<Record<WorkType, string>>;
  readonly sha256: Readonly<Record<WorkType, string>>;
  readonly tables: Readonly<Record<WorkType, readonly PremiumTableRow[]>>;
}

export const RATE_TABLES: readonly RateTableEntry[] = [
  {
    effectiveFrom: QBCC_TABLE_EFFECTIVE_FROM,
    effectiveDate: QBCC_TABLE_EFFECTIVE_DATE,
    status: "official",
    sourceUrls: {
      "new-construction": QBCC_TABLE_METADATA["new-construction"].sourceUrl,
      renovation: QBCC_TABLE_METADATA.renovation.sourceUrl,
    },
    retrievedOn: {
      "new-construction": QBCC_TABLE_METADATA["new-construction"].retrievedOn,
      renovation: QBCC_TABLE_METADATA.renovation.retrievedOn,
    },
    sha256: {
      "new-construction": QBCC_TABLE_METADATA["new-construction"].sha256,
      renovation: QBCC_TABLE_METADATA.renovation.sha256,
    },
    tables: {
      "new-construction": NEW_HOME_TABLE,
      renovation: ALTERATIONS_TABLE,
    },
  },
];

export function getOfficialRateTable(
  tables: readonly RateTableEntry[] = RATE_TABLES,
): RateTableEntry {
  const official = tables.filter((entry) => entry.status === "official");
  if (official.length === 0) {
    throw new Error("No official QBCC rate table is configured.");
  }
  return official.reduce((latest, entry) =>
    entry.effectiveFrom > latest.effectiveFrom ? entry : latest,
  );
}

export function getOfficialRateTableForYear(
  year: number,
  tables: readonly RateTableEntry[] = RATE_TABLES,
): RateTableEntry | null {
  const prefix = `${year}-`;
  const match = tables.find(
    (entry) => entry.status === "official" && entry.effectiveFrom.startsWith(prefix),
  );
  return match ?? null;
}

export function getOfficialRateTableYears(
  tables: readonly RateTableEntry[] = RATE_TABLES,
): number[] {
  return tables
    .filter((entry) => entry.status === "official")
    .map((entry) => Number(entry.effectiveFrom.slice(0, 4)))
    .filter((year) => Number.isInteger(year));
}
export interface QuoteInput {
  workType: WorkType;
  insurableValue: number;
  units: number;
  qleaveCostExGst?: number;
}
export interface Quote extends QuoteInput {
  premium: number;
  qleave: number;
  total: number;
  qleaveBasis: number;
  rateVersion: string;
  revision: string;
}
export const currency = (value: number) =>
  value.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
export function calculateQuote(input: QuoteInput): Quote {
  if (!["new-construction", "renovation"].includes(input.workType))
    throw new Error("Select a valid work type.");
  if (
    !Number.isFinite(input.insurableValue) ||
    input.insurableValue < 0 ||
    input.insurableValue > MAX_VALUE
  )
    throw new Error("Enter a value between $0 and $1 billion.");
  if (
    !Number.isInteger(input.units) ||
    input.units < 1 ||
    input.units > MAX_UNITS
  )
    throw new Error(`Units must be a whole number from 1 to ${MAX_UNITS}.`);
  if (
    input.qleaveCostExGst !== undefined &&
    (!Number.isFinite(input.qleaveCostExGst) ||
      input.qleaveCostExGst < 0 ||
      input.qleaveCostExGst > MAX_VALUE)
  )
    throw new Error("Enter a valid QLeave cost excluding GST.");
  const value = Math.round(input.insurableValue * 100) / 100;
  const qleaveBasis =
    Math.round((input.qleaveCostExGst ?? value / 1.1) * 100) / 100;
  // Check the total job value before applying the per-dwelling rating bands.
  const premium =
    value <= MIN_INSURABLE_VALUE
      ? 0
      : Math.round(
          (input.workType === "new-construction"
            ? input.units === 1
              ? calculateQLDHomeWarrantyPremium(value)
              : calculateMultipleDwellingsPremium(value, input.units)
            : input.units === 1
              ? calculateQLDRenovationPremium(value)
              : calculateMultipleUnitsPremium(value, input.units)) * 100,
        ) / 100;
  const qleave =
    qleaveBasis >= 150000 ? Math.round(qleaveBasis * 0.00575 * 100) / 100 : 0;
  return {
    ...input,
    insurableValue: value,
    qleaveCostExGst: input.qleaveCostExGst === undefined ? undefined : qleaveBasis,
    premium,
    qleave,
    total: Math.round((premium + qleave) * 100) / 100,
    qleaveBasis,
    rateVersion: RATE_VERSION,
    revision: `${input.workType}:${value}:${input.units}:${input.qleaveCostExGst === undefined ? "auto" : qleaveBasis}:${RATE_VERSION}`,
  };
}
export function quotePath(quote: QuoteInput, edit = false) {
  const search = new URLSearchParams();
  if (edit) {
    search.set("type", quote.workType);
    search.set("value", String(quote.insurableValue));
  }
  if (quote.units > 1) search.set("units", String(quote.units));
  if (quote.qleaveCostExGst !== undefined)
    search.set("qleave", String(quote.qleaveCostExGst));
  return `${edit ? "/" : `/estimate/${quote.workType}/${quote.insurableValue}`}${search.size ? `?${search}` : ""}`;
}
export function quoteSummary(quote: Quote) {
  return [
    `QBCC + QLeave estimate`,
    `${quote.workType === "new-construction" ? "New construction" : "Renovation"} · ${quote.units} dwelling${quote.units === 1 ? "" : "s"}`,
    `Insurable value (incl. GST): ${currency(quote.insurableValue)}`,
    `QBCC: ${currency(quote.premium)}`,
    `QLeave: ${currency(quote.qleave)} (cost excl. GST: ${currency(quote.qleaveBasis)})`,
    `Estimated total: ${currency(quote.total)}`,
    `Rates reviewed ${RATE_REVIEWED}. Confirm eligibility and final amounts with QBCC and QLeave.`,
    SITE_URL + quotePath(quote),
  ].join("\n");
}
