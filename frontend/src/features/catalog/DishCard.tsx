import { useEffect, useRef } from "react";
import { Plus } from "lucide-react";
import { FoodImage } from "@/components/common/FoodImage";
import { PriceText } from "@/components/common/PriceText";
import { QuantityStepper } from "@/components/common/QuantityStepper";
import { useShop } from "@/features/cart/ShopContext";
import { api } from "@/lib/api";
import type { Product, Store } from "@/types";
export function DishCard({
  p,
  store,
  index,
  requestId,
  compact = false,
}: {
  p: Product;
  store?: Store;
  index: number;
  requestId: string;
  compact?: boolean;
}) {
  const s = useShop(),
    ref = useRef<HTMLElement>(null),
    seen = useRef(""),
    first = p.skus[0],
    choices = p.skus.length > 1 || !!p.specGroups?.length;
  const count = s.cart.items
      .filter((i) => i.productId === p.id)
      .reduce((a, i) => a + i.quantity, 0),
    sold = !store?.open || !p.skus.some((k) => k.available > 0);
  function track(type: string) {
    if (s.user)
      void api("/behavior-events/batch", {
        method: "POST",
        body: JSON.stringify({
          events: [
            {
              eventId: crypto.randomUUID(),
              type,
              productId: p.id,
              requestId,
              position: index,
              scene: compact ? "home" : "store-menu",
              price: Math.min(...p.skus.map((k) => k.price)),
              occurredAt: new Date().toISOString(),
            },
          ],
        }),
      }).catch(() => {});
  }
  useEffect(() => {
    const el = ref.current;
    if (!el || !s.user) return;
    let t: ReturnType<typeof setTimeout>;
    const obs = new IntersectionObserver(
      ([entry]) => {
        clearTimeout(t);
        if (entry.intersectionRatio >= 0.5 && seen.current !== requestId)
          t = setTimeout(() => {
            seen.current = requestId;
            track("EXPOSURE");
          }, 500);
      },
      { threshold: 0.5 },
    );
    obs.observe(el);
    return () => {
      obs.disconnect();
      clearTimeout(t);
    };
  }, [requestId, p.id, s.user?.id, index]);
  return (
    <article
      ref={ref}
      className={
        "dish-card " + (compact ? "compact " : "") + (sold ? "sold" : "")
      }
    >
      <div className="dish-photo">
        <FoodImage productId={p.id} name={p.name} image={p.image} />
        {sold && <span>今日售罄</span>}
      </div>
      <div className="dish-info">
        <small>{compact ? store?.name : p.tags.join(" · ")}</small>
        <h3>{p.name}</h3>
        {!compact && (
          <p>
            {p.description} {p.ingredientsKnown && p.ingredients?.join("、")}
          </p>
        )}
        {!!p.monthlySales && <small>月售 {p.monthlySales}</small>}
        <footer>
          <PriceText
            fen={Math.min(...p.skus.map((k) => k.price))}
            from={choices}
          />
          {!compact && !choices && count > 0 ? (
            <QuantityStepper
              disabled={s.busy}
              max={Math.min(first.available, 99)}
              value={count}
              onChange={(n) =>
                void s.run(async () => {
                  await s.change(
                    first.id,
                    n,
                    s.cart.items.find((i) => i.skuId === first.id)?.note ?? "",
                  );
                })
              }
            />
          ) : (
            <button
              aria-label={"选择" + p.name}
              className="add-dish"
              disabled={sold}
              onClick={() => {
                track("CLICK");
                track("VIEW");
                s.choose(p);
              }}
            >
              {choices && !compact ? "选规格" : <Plus size={16} />}{" "}
              {count > 0 && <sup>{count}</sup>}
            </button>
          )}
        </footer>
      </div>
    </article>
  );
}
