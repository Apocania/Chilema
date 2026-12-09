import { toast } from "sonner";
import { useShop } from "@/features/cart/ShopContext";
import { api } from "@/lib/api";
import type { Order, Product, Store } from "@/types";
export function ReorderButton({ order }: { order: Order }) {
  const s = useShop();
  async function add() {
    const menu = await api<{ store: Store; products: Product[] }>(
      "/stores/" + order.storeId + "/menu",
    );
    if (!menu.store.open) {
      toast.error("门店正在休息");
      return;
    }
    const skus = new Map(
        menu.products.flatMap((p) => p.skus.map((k) => [k.id, k] as const)),
      ),
      skipped: string[] = [];
    let cart = s.cart,
      added = 0;
    try {
      for (const item of order.snapshot.items) {
        const sku = skus.get(item.skuId),
          previous = cart.items.find((i) => i.skuId === item.skuId),
          count = previous?.quantity ?? 0;
        const increase = Math.min(
          item.quantity,
          Math.max(0, Math.min(99, sku?.available ?? 0) - count),
        );
        if (increase < item.quantity)
          skipped.push(item.name + " ×" + (item.quantity - increase));
        if (!increase) continue;
        cart = await s.change(
          item.skuId,
          count + increase,
          previous?.note || item.note,
          cart.storeId !== order.storeId,
          cart.version,
        );
        added += increase;
      }
    } catch (error) {
      await s.cartQuery.refetch();
      throw new Error(
        (added ? "已加购 " + added + " 份。" : "") +
          (error instanceof Error ? error.message : "加购中断，请核对购物车"),
      );
    }
    if (skipped.length)
      toast.info("已跳过缺货或下架餐品：" + skipped.join("、"));
    if (added) {
      toast.success("已加购 " + added + " 份");
      s.navigate("/store/" + order.storeId);
    }
  }
  return (
    <button
      className="secondary"
      disabled={s.busy || s.cartQuery.isPending}
      onClick={() => s.cross(order.storeId, add)}
    >
      再来一单
    </button>
  );
}
