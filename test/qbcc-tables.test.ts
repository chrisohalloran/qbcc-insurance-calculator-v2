import test from "node:test";
import assert from "node:assert/strict";
import {
  ALTERATIONS_PREMIUM_TABLE,
  NEW_HOME_PREMIUM_TABLE,
  QBCC_TABLE_EFFECTIVE_DATE,
  QBCC_TABLE_EFFECTIVE_FROM,
  QBCC_TABLE_METADATA,
} from "../lib/qbcc-tables";
import {
  calculateQLDHomeWarrantyPremium,
  calculateQLDRenovationPremium,
} from "../lib/premium-calculator";
import { calculateQuote } from "../lib/quote";

// 45 sampled rows per table verified directly against the official QBCC PDFs (effective 1 July 2020)
const NEW_HOME_OFFICIAL_SAMPLES: ReadonlyArray<readonly [number, number]> = [
  [3300, 194.25],
  [4000, 197.5],
  [5000, 202.15],
  [10000, 225.4],
  [25000, 295.25],
  [50000, 411.5],
  [75000, 527.9],
  [100000, 644.2],
  [150000, 876.8],
  [165000, 946.6],
  [200000, 1109.45],
  [240000, 1295.6],
  [241000, 1300.3],
  [250000, 1342.15],
  [300000, 2102.1],
  [350000, 2862.15],
  [400000, 3622.2],
  [450000, 4382.2],
  [500000, 5142.25],
  [600000, 6662.3],
  [750000, 8942.3],
  [900000, 10347.55],
  [1000000, 10992.8],
  [1005000, 11025.1],
  [1006000, 11031.5],
  [1011000, 11063.8],
  [1053000, 11334.8],
  [1123000, 11786.45],
  [1209000, 12341.35],
  [1254000, 12631.8],
  [1329000, 13115.7],
  [1417000, 13683.45],
  [1500000, 14219],
  [1623000, 15012.7],
  [1722000, 15651.45],
  [1850000, 16477.4],
  [1999000, 17438.8],
  [2000000, 17445.2],
  [2154000, 17942.1],
  [2345000, 18558.25],
  [2500000, 19058.35],
  [2678000, 19632.6],
  [2821000, 20093.95],
  [2999000, 20668.2],
  [3000000, 20671.45],
];

const ALTERATIONS_OFFICIAL_SAMPLES: ReadonlyArray<readonly [number, number]> = [
  [3300, 209.85],
  [4000, 214.85],
  [5000, 222],
  [10000, 257.7],
  [25000, 364.7],
  [50000, 543.1],
  [75000, 721.45],
  [100000, 899.8],
  [150000, 1256.6],
  [165000, 1493.8],
  [200000, 2047.6],
  [240000, 2680.45],
  [241000, 2696.3],
  [250000, 2838.7],
  [300000, 3629.65],
  [350000, 4420.7],
  [400000, 4886.05],
  [450000, 5351.4],
  [500000, 5816.7],
  [600000, 6747.35],
  [750000, 7231.25],
  [900000, 7715.15],
  [1000000, 8037.8],
  [1005000, 8053.95],
  [1006000, 8057.2],
  [1011000, 8073.25],
  [1053000, 8208.75],
  [1123000, 8434.6],
  [1209000, 8712.05],
  [1254000, 8857.3],
  [1329000, 9099.2],
  [1417000, 9383.1],
  [1500000, 9650.9],
  [1623000, 10047.7],
  [1722000, 10367.1],
  [1850000, 10780.15],
  [1999000, 11260.75],
  [2000000, 11263.95],
  [2154000, 11760.9],
  [2345000, 12377.05],
  [2500000, 12877.1],
  [2678000, 13451.3],
  [2821000, 13912.7],
  [2999000, 14486.95],
  [3000000, 14490.25],
];

test("official QBCC tables record sourceUrl, retrievedOn, sha256, and effective date metadata", () => {
  assert.equal(QBCC_TABLE_EFFECTIVE_DATE, "1 July 2020");
  assert.equal(QBCC_TABLE_EFFECTIVE_FROM, "2020-07-01");

  for (const key of ["new-construction", "renovation"] as const) {
    const meta = QBCC_TABLE_METADATA[key];
    assert.match(meta.sourceUrl, /^https:\/\/www\.qbcc\.qld\.gov\.au\/.*\.pdf$/);
    assert.match(meta.retrievedOn, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(meta.sha256, /^[a-f0-9]{64}$/);
    assert.equal(meta.effectiveDate, "1 July 2020");
    assert.equal(meta.effectiveFrom, "2020-07-01");
  }
});

test("both official tables contain every $1,000 band from $3,300 to $3,000,000 in ascending order", () => {
  for (const table of [NEW_HOME_PREMIUM_TABLE, ALTERATIONS_PREMIUM_TABLE]) {
    assert.equal(table.length, 2998);
    assert.equal(table[0].value, 3300);
    assert.equal(table[1].value, 4000);
    assert.equal(table[table.length - 1].value, 3_000_000);

    for (let i = 1; i < table.length; i++) {
      const expectedValue = i === 1 ? 4000 : table[i - 1].value + 1000;
      assert.equal(table[i].value, expectedValue);
      assert.ok(
        table[i].premium >= table[i - 1].premium,
        `non-monotonic premium at ${table[i].value}`,
      );
    }
  }
});

test("new-home calculator matches 45 sampled official QBCC PDF rows to the cent (including $1,329,000)", () => {
  assert.ok(NEW_HOME_OFFICIAL_SAMPLES.length >= 40);
  for (const [value, expected] of NEW_HOME_OFFICIAL_SAMPLES) {
    assert.equal(
      calculateQLDHomeWarrantyPremium(value),
      expected,
      `new-home $${value}`,
    );
    if (value > 3300) {
      assert.equal(
        calculateQuote({
          workType: "new-construction",
          insurableValue: value,
          units: 1,
        }).premium,
        expected,
        `calculateQuote new-home $${value}`,
      );
    }
  }
});

test("alterations calculator matches 45 sampled official QBCC PDF rows to the cent (including $1,209,000)", () => {
  assert.ok(ALTERATIONS_OFFICIAL_SAMPLES.length >= 40);
  for (const [value, expected] of ALTERATIONS_OFFICIAL_SAMPLES) {
    assert.equal(
      calculateQLDRenovationPremium(value),
      expected,
      `alterations $${value}`,
    );
    if (value > 3300) {
      assert.equal(
        calculateQuote({
          workType: "renovation",
          insurableValue: value,
          units: 1,
        }).premium,
        expected,
        `calculateQuote alterations $${value}`,
      );
    }
  }
});

test("rounding up to the next $1,000 and over-$3,000,000 formula preserve official QBCC rules", () => {
  assert.equal(calculateQLDHomeWarrantyPremium(3299.99), 0);
  assert.equal(calculateQLDHomeWarrantyPremium(3300), 194.25);
  assert.equal(calculateQLDHomeWarrantyPremium(3300.01), 197.5);
  assert.equal(calculateQLDHomeWarrantyPremium(1_328_000.01), 13115.7);
  assert.equal(calculateQLDHomeWarrantyPremium(3_000_000.01), 20674.65);
  assert.equal(calculateQLDHomeWarrantyPremium(3_500_000), 22271.45);

  assert.equal(calculateQLDRenovationPremium(3299.99), 0);
  assert.equal(calculateQLDRenovationPremium(3300), 209.85);
  assert.equal(calculateQLDRenovationPremium(3300.01), 214.85);
  assert.equal(calculateQLDRenovationPremium(1_208_000.01), 8712.05);
  assert.equal(calculateQLDRenovationPremium(3_000_000.01), 14493.45);
  assert.equal(calculateQLDRenovationPremium(3_500_000), 16090.25);
});
