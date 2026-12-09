import type { SpecGroup, SpecType, SpecValues } from "@/types";

export const SPEC_TYPES: SpecType[] = ["PORTION", "SWEETNESS", "SPICE", "ICE"];
export const SPEC_LABELS: Record<SpecType, string> = {
  PORTION: "分量",
  SWEETNESS: "甜度",
  SPICE: "辣度",
  ICE: "冰度",
};
export const SPEC_EXAMPLES: Record<SpecType, string[]> = {
  PORTION: ["中杯", "大杯"],
  SWEETNESS: ["无糖", "三分糖", "半糖", "全糖"],
  SPICE: ["不辣", "微辣", "中辣", "重辣"],
  ICE: ["去冰", "少少冰", "少冰", "全冰"],
};
export const specKey = (values: SpecValues) =>
  JSON.stringify(
    SPEC_TYPES.filter((t) => values[t]).map((t) => [t, values[t]]),
  );
export const specName = (groups: SpecGroup[], values: SpecValues) =>
  groups
    .map(
      (g) => g.options.find((o) => o.id === values[g.type])?.label.trim() ?? "",
    )
    .join(" · ");
export function specCombinations(groups: SpecGroup[]): SpecValues[] {
  if (!groups.length || groups.some((g) => !g.options.length)) return [];
  if (groups.reduce((n, g) => n * g.options.length, 1) > 100) return [];
  return groups.reduce<SpecValues[]>(
    (rows, g) =>
      rows.flatMap((row) => g.options.map((o) => ({ ...row, [g.type]: o.id }))),
    [{}],
  );
}
