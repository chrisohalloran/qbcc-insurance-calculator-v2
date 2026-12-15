import { LEVA_ORG, siteWideWebsiteSchema } from "./homepage-agent";
import {
  getOfficialRateTableYears,
  QBCC_SOURCE,
  RATE_REVIEWED,
  RATE_TABLES,
  SITE_URL,
  type RateTableEntry,
} from "./quote";

export const PREMIUM_TABLE_H1 = "QBCC home warranty insurance table 2026";
export const PREMIUM_TABLE_INTRO =
  "Compare estimates for one dwelling, then adjust the project details in the calculator.";
export const PREMIUM_TABLE_URL = `${SITE_URL}/premium-table`;
export const PREMIUM_TABLE_2027_NOTE =
  "2027 rates: current table applies until QBCC publishes";

export const PREMIUM_TABLE_COLUMNS = [
  "Value incl. GST",
  "New home premium",
  "Renovation premium",
  "QLeave",
] as const;

export const PREMIUM_TABLE_FAQS = [
  {
    question: "Which premium table should I use?",
    answer:
      "QBCC publishes separate tables for new home construction and for renovations, alterations, additions and repairs. Choose the table that matches the work, then find the band for its insurable value including GST. The examples below are estimates, not a replacement for the full official tables.",
  },
  {
    question: "When does QLeave apply?",
    answer:
      "The levy is 0.575% when the cost of work reaches $150,000 excluding GST. With 10% GST throughout, this corresponds to $165,000 including GST. Use the separate QLeave cost input if its basis differs from the QBCC insurable value.",
  },
  {
    question: "Is this a new set of 2026 rates?",
    answer:
      "The year identifies this guide, not a new rate commencement date. These estimates use the tables effective 1 July 2020. Check QBCC’s official download page for the table applicable when you take out cover.",
  },
  {
    question: "What is included in the insurable value?",
    answer:
      "The insurable value is not always the contract price. Owner-supplied materials and the QLeave levy can affect the amount used by QBCC. Confirm that basis before entering a value; the examples do not adjust it automatically for those items.",
  },
] as const;

const MONTHS: Record<string, string> = {
  january: "01",
  february: "02",
  march: "03",
  april: "04",
  may: "05",
  june: "06",
  july: "07",
  august: "08",
  september: "09",
  october: "10",
  november: "11",
  december: "12",
};

export function parseReviewedDateToIso(reviewed: string): string {
  const isoMatch = reviewed.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (isoMatch) return isoMatch[1];
  const parts = reviewed.trim().match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!parts) {
    throw new Error(`Unable to parse reviewed date: ${reviewed}`);
  }
  const day = parts[1].padStart(2, "0");
  const month = MONTHS[parts[2].toLowerCase()];
  if (!month) {
    throw new Error(`Unknown month in reviewed date: ${reviewed}`);
  }
  return `${parts[3]}-${month}-${day}`;
}

export function buildPremiumTableJsonLd(options?: {
  name?: string;
  description?: string;
  url?: string;
  dateModified?: string;
}) {
  const websiteNode = { ...siteWideWebsiteSchema };
  const faqPage = {
    "@type": "FAQPage" as const,
    mainEntity: PREMIUM_TABLE_FAQS.map((faq) => ({
      "@type": "Question" as const,
      name: faq.question,
      acceptedAnswer: {
        "@type": "Answer" as const,
        text: faq.answer,
      },
    })),
  };
  const dataset = {
    "@type": "Dataset" as const,
    name: options?.name ?? PREMIUM_TABLE_H1,
    description: options?.description ?? PREMIUM_TABLE_INTRO,
    url: options?.url ?? PREMIUM_TABLE_URL,
    creator: LEVA_ORG,
    publisher: LEVA_ORG,
    isBasedOn: QBCC_SOURCE,
    dateModified: options?.dateModified ?? parseReviewedDateToIso(RATE_REVIEWED),
    spatialCoverage: "Queensland, Australia",
    isAccessibleForFree: true,
    variableMeasured: [...PREMIUM_TABLE_COLUMNS],
  };

  return {
    "@context": "https://schema.org" as const,
    "@graph": [websiteNode, faqPage, dataset] as const,
  };
}

export const premiumTableJsonLd = buildPremiumTableJsonLd();

export function getOfficialYearSitemapEntries(
  tables: readonly RateTableEntry[] = RATE_TABLES,
) {
  return getOfficialRateTableYears(tables)
    .filter((year) => year >= 2027)
    .map((year) => {
      const entry = tables.find(
        (t) => t.status === "official" && t.effectiveFrom.startsWith(`${year}-`),
      );
      const modified = entry
        ? new Date(entry.retrievedOn["new-construction"])
        : new Date("2026-09-14");
      return {
        url: `${SITE_URL}/premium-table/${year}`,
        lastModified: modified,
        changeFrequency: "monthly" as const,
        priority: 0.9,
      };
    });
}
