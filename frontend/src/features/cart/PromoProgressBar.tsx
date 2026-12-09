import { money } from "@/lib/api";
import type { Store } from "@/types";
export function promoText(subtotal: number, store?: Store) {
  if (!store) return "";
  if (subtotal < store.minSpend)
    return "还差 " + money(store.minSpend - subtotal) + " 起送";
  if (!store.discountThreshold || !store.discountAmount) return "已达起送价";
  return subtotal < store.discountThreshold
    ? "再加 " +
        money(store.discountThreshold - subtotal) +
        " 即可减 " +
        money(store.discountAmount)
    : "已享满 " +
        money(store.discountThreshold) +
        " 减 " +
        money(store.discountAmount);
}
export function PromoProgressBar({
  store,
  subtotal,
}: {
  store?: Store;
  subtotal: number;
}) {
  if (!store) return null;
  const limit =
    subtotal < store.minSpend
      ? store.minSpend
      : store.discountThreshold || store.minSpend;
  return (
    <div className={"promo-progress " + (subtotal >= limit ? "achieved" : "")}>
      <strong>{promoText(subtotal, store)}</strong>
      <progress value={Math.min(subtotal, limit || 1)} max={limit || 1} />
    </div>
  );
}
