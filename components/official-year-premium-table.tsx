import { ContentLayout } from "@/components/content-layout";
import {
  buildPremiumTableJsonLd,
  PREMIUM_TABLE_COLUMNS,
} from "@/lib/premium-table-agent";
import {
  currency,
  QBCC_SOURCE,
  QLEAVE_SOURCE,
  SITE_URL,
  type RateTableEntry,
} from "@/lib/quote";

export function OfficialYearPremiumTable({
  year,
  entry,
}: {
  year: number;
  entry: RateTableEntry;
}) {
  const name = `QBCC home warranty insurance table ${year}`;
  const description = `Official QBCC home warranty insurance premium table effective ${entry.effectiveDate}.`;
  const url = `${SITE_URL}/premium-table/${year}`;
  const dateModified =
    entry.retrievedOn["new-construction"] >= entry.retrievedOn.renovation
      ? entry.retrievedOn["new-construction"]
      : entry.retrievedOn.renovation;
  const jsonLd = buildPremiumTableJsonLd({
    name,
    description,
    url,
    dateModified,
  });

  const newHomeByValue = new Map(
    entry.tables["new-construction"].map((row) => [row.value, row.premium]),
  );
  const renovationByValue = new Map(
    entry.tables.renovation.map((row) => [row.value, row.premium]),
  );
  const sampleValues = entry.tables["new-construction"]
    .map((row) => row.value)
    .filter((_, idx, arr) => idx === 0 || idx === arr.length - 1 || idx % 100 === 0);

  return (
    <ContentLayout currentPath={`/premium-table/${year}`} title={name} intro={description}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <p>
        Published by Leva Solutions. Official QBCC tables effective {entry.effectiveDate}.
        Retrieved {dateModified}.
      </p>
      <p>
        <a href={QBCC_SOURCE}>Official QBCC premium tables</a> ·{" "}
        <a href={QLEAVE_SOURCE}>Official QLeave levy calculator</a>
      </p>
      <div className="overflow-x-auto">
        <table>
          <thead>
            <tr>
              {PREMIUM_TABLE_COLUMNS.slice(0, 3).map((heading) => (
                <th key={heading}>{heading}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sampleValues.map((value) => {
              const nh = newHomeByValue.get(value);
              const ren = renovationByValue.get(value);
              if (nh === undefined || ren === undefined) return null;
              return (
                <tr key={value}>
                  <th>{currency(value)}</th>
                  <td>{currency(nh)}</td>
                  <td>{currency(ren)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </ContentLayout>
  );
}
