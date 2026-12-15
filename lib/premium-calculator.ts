import {
  ALTERATIONS_PREMIUM_TABLE,
  NEW_HOME_PREMIUM_TABLE,
  type PremiumTableRow,
} from "./qbcc-tables";

export {
  NEW_HOME_PREMIUM_TABLE as NEW_HOME_TABLE,
  ALTERATIONS_PREMIUM_TABLE as ALTERATIONS_TABLE,
  type PremiumTableRow,
};

function lookupOfficialTablePremium(
  table: readonly PremiumTableRow[],
  insurableValue: number,
): number {
  if (typeof insurableValue !== "number" || isNaN(insurableValue) || insurableValue < 0) {
    return 0;
  }

  // Minimum insurable value threshold is $3,300
  if (insurableValue < 3300) {
    return 0;
  }

  // $3,300 has its own "up to" band and must not be rounded to $4,000.
  if (insurableValue === 3300) {
    return table[0].premium;
  }

  // Round up to the next $1,000 as per the official QBCC table rule:
  // "For the Insurable Value: any amount over the $1,000 threshold requires payment of the next level premium."
  const roundedValue =
    insurableValue % 1000 > 0
      ? Math.floor(insurableValue / 1000) * 1000 + 1000
      : insurableValue;

  // Over $3,000,000: base $3,000,000 premium + ($3.20 for every $1,000 over $3,000,000)
  if (roundedValue > 3_000_000) {
    const baseAmount = table[table.length - 1].premium;
    const excessThousands = Math.ceil((roundedValue - 3_000_000) / 1000);
    return Math.round((baseAmount + excessThousands * 3.2) * 100) / 100;
  }

  const index = roundedValue / 1000 - 3;
  const direct = table[index];
  if (direct && direct.value === roundedValue) {
    return direct.premium;
  }

  const exactMatch = table.find((entry) => entry.value === roundedValue);
  if (exactMatch) {
    return exactMatch.premium;
  }

  throw new Error(`Missing official QBCC table row for $${roundedValue}`);
}

/**
 * Calculates the premium for Queensland Home Warranty Scheme for construction of a new residence
 * based on the official QBCC premium table (effective 1 July 2020).
 *
 * @param {number} insurableValue - The insurable value in dollars
 * @returns {number} The calculated premium in dollars
 */
export function calculateQLDHomeWarrantyPremium(insurableValue: number): number {
  return lookupOfficialTablePremium(NEW_HOME_PREMIUM_TABLE, insurableValue);
}

/**
 * For multiple dwellings, calculate as per the note in the document:
 * "For multiple dwellings: one premium is payable on each individual residence e.g. round up to next whole value.
 * (Divide the total insurable value by the number of units to calculate the premium)."
 *
 * @param {number} totalInsurableValue - The total insurable value in dollars
 * @param {number} numberOfUnits - The number of units
 * @returns {number} The calculated premium in dollars
 */
export function calculateMultipleDwellingsPremium(totalInsurableValue: number, numberOfUnits: number): number {
  if (numberOfUnits <= 0) {
    throw new Error("Number of units must be positive");
  }

  const valuePerUnit = totalInsurableValue / numberOfUnits;

  // The official table requires the up-to-$3,300 band for each dwelling when
  // the overall insured work is in scope but the notional per-dwelling value
  // falls below $3,300.
  const premiumPerUnit =
    totalInsurableValue >= 3300 && valuePerUnit < 3300
      ? calculateQLDHomeWarrantyPremium(3300)
      : calculateQLDHomeWarrantyPremium(valuePerUnit);

  return premiumPerUnit * numberOfUnits;
}

/**
 * Calculates the premium for Queensland Home Warranty Scheme for renovations, alterations,
 * additions, repairs, extensions, or the construction of a related roofed building
 * such as a shed, carport or similar, or the construction of a swimming pool
 * based on the official QBCC premium table (effective 1 July 2020).
 *
 * @param {number} insurableValue - The insurable value in dollars
 * @returns {number} The calculated premium in dollars
 */
export function calculateQLDRenovationPremium(insurableValue: number): number {
  return lookupOfficialTablePremium(ALTERATIONS_PREMIUM_TABLE, insurableValue);
}

/**
 * For multiple dwellings with notional pricing, calculate as per the note in the document:
 * "Where notional pricing does apply, a premium is payable for each residential unit,
 * with the premium payable for each unit calculated by dividing the entire insurable
 * value by the number of units."
 *
 * @param {number} totalInsurableValue - The total insurable value in dollars
 * @param {number} numberOfUnits - The number of units
 * @returns {number} The calculated premium in dollars
 */
export function calculateMultipleUnitsPremium(totalInsurableValue: number, numberOfUnits: number): number {
  if (numberOfUnits <= 0) {
    throw new Error("Number of units must be positive");
  }

  const valuePerUnit = totalInsurableValue / numberOfUnits;

  // The official table requires the up-to-$3,300 band for each unit when the
  // overall insured work is in scope but the notional per-unit value falls
  // below $3,300.
  const premiumPerUnit =
    totalInsurableValue >= 3300 && valuePerUnit < 3300
      ? calculateQLDRenovationPremium(3300)
      : calculateQLDRenovationPremium(valuePerUnit);

  return premiumPerUnit * numberOfUnits;
}

/**
 * Calculates the QLeave Levy for Queensland building and construction work.
 * The levy is 0.575% of the total cost of work (GST exclusive), applicable if the
 * total cost of work is $150,000 (GST exclusive) or more.
 *
 * @param {number} insurableValue - The insurable value in dollars (assumed GST Inclusive)
 * @returns {number} The calculated levy in dollars
 */
export function calculateQLeaveLevy(insurableValue: number): number {
  if (typeof insurableValue !== "number" || isNaN(insurableValue) || insurableValue < 0) {
    return 0;
  }

  const gstExclusiveValue = Math.round((insurableValue / 1.1) * 100) / 100;

  if (gstExclusiveValue < 150000) {
    return 0;
  }

  // Levy Rate: 0.575% of the GST exclusive cost of work
  // 0.35% (Portable Long Service Leave) + 0.125% (WHS) + 0.1% (Construction Skills) = 0.575%
  return gstExclusiveValue * 0.00575;
}
