import { notFound } from "next/navigation";
import { OfficialYearPremiumTable } from "@/components/official-year-premium-table";
import { getOfficialRateTableForYear } from "@/lib/quote";

export default async function YearlyPremiumTablePage({
  params,
}: {
  params: Promise<{ year: string }>;
}) {
  const { year: rawYear } = await params;
  if (!/^\d{4}$/.test(rawYear)) {
    notFound();
  }
  const year = Number(rawYear);
  const official = getOfficialRateTableForYear(year);
  if (!official || year < 2027) {
    notFound();
  }
  return <OfficialYearPremiumTable year={year} entry={official} />;
}
