import { useShop } from "./ShopContext";
import { PromoProgressBar } from "./PromoProgressBar";
import { api, money } from "@/lib/api";
import type { Cart } from "@/types";
import { QuantityStepper } from "@/components/common/QuantityStepper";
import { EmptyState } from "@/components/common/EmptyState";
export function CartPanel({ inSheet = false }: { inSheet?: boolean }) {
  const s = useShop();
  return (
    <div className="cart-panel">
      <header>
        <h2>{inSheet ? s.cartStore?.name : "我的购物车"}</h2>
        {s.cart.items.length > 0 && (
          <button
            className="text-button"
            disabled={s.busy}
            onClick={() =>
              void s.run(async () => {
                const next = await api<Cart>(
                  "/cart?version=" + s.cart.version,
                  { method: "DELETE" },
                );
                s.qc.setQueryData(["cart", s.user?.id], next);
              })
            }
          >
            清空
          </button>
        )}
      </header>
      {s.cartQuery.isError ? (
        <EmptyState retry={() => void s.cartQuery.refetch()}>
          购物车暂时无法读取
        </EmptyState>
      ) : !s.quantity ? (
        <EmptyState>还没有选购餐品</EmptyState>
      ) : (
        <>
          {!inSheet && <p>{s.cartStore?.name}</p>}
          <PromoProgressBar subtotal={s.subtotal} store={s.cartStore} />
          {s.cart.items.map((i) => (
            <div className="cart-line" key={i.skuId}>
              <div>
                <b>{i.name}</b>
                <small>
                  {i.skuName} {i.note}
                </small>
                <strong>{money(i.price * i.quantity)}</strong>
              </div>
              <QuantityStepper
                value={i.quantity}
                max={Math.min(99, i.available ?? 99)}
                disabled={s.busy}
                onChange={(n) =>
                  void s.run(async () => {
                    await s.change(i.skuId, n, i.note);
                  })
                }
              />
            </div>
          ))}
          <button
            className="primary full"
            aria-label="去结算"
            disabled={s.subtotal < (s.cartStore?.minSpend ?? 0)}
            onClick={() => {
              s.setSheet(null);
              s.navigate("/checkout");
            }}
          >
            {s.subtotal < (s.cartStore?.minSpend ?? 0)
              ? "差 " + money(s.cartStore!.minSpend - s.subtotal) + " 起送"
              : "去结算 " + money(s.subtotal)}
          </button>
        </>
      )}
    </div>
  );
}
