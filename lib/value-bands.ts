export type ContractValueBand =
  | "<20k"
  | "20-100k"
  | "100-300k"
  | "300k-1m"
  | "1m+";

export function getContractValueBand(value: number): ContractValueBand {
  if (value < 20_000) return "<20k";
  if (value < 100_000) return "20-100k";
  if (value < 300_000) return "100-300k";
  if (value < 1_000_000) return "300k-1m";
  return "1m+";
}
