import type { MerchantStore, User } from "@/types";
export type MerchantTabProps = {
  activeStore: MerchantStore;
  user: User;
  busy: boolean;
  mutate: (fn: () => Promise<void>, message: string) => Promise<void>;
  setErrorMessage: (s: string) => void;
};
export const COMMON_INGREDIENTS = [
  "鸡肉",
  "牛肉",
  "大米",
  "小麦",
  "鸡蛋",
  "大豆",
  "乳制品",
  "辣椒",
  "坚果",
  "葱",
  "蔬菜",
] as const;

export function parseIngredientsText(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[,，、]/)) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

export function toggleIngredientText(raw: string, term: string): string {
  const list = parseIngredientsText(raw);
  const next = list.includes(term)
    ? list.filter((item) => item !== term)
    : [...list, term];
  return next.join("、");
}

export function fenToYuanInput(fen: number): string {
  return (fen / 100).toFixed(fen % 100 === 0 ? 0 : 2);
}

export function parseYuanToFen(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const value = Math.round(Number(trimmed) * 100);
  return Number.isSafeInteger(value) ? value : null;
}
