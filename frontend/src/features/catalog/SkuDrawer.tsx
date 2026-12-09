import { Textarea } from "@/components/ui/primitives";
import { useState } from "react";
import { useShop } from "@/features/cart/ShopContext";
import { Overlay } from "@/components/ui/Overlay";
import { FoodImage } from "@/components/common/FoodImage";
import { QuantityStepper } from "@/components/common/QuantityStepper";
import { money } from "@/lib/api";
import Selector from "@/features/catalog/SkuSelector";
import type { Product } from "@/types";
export function SkuDrawer({ product: p }: { product: Product }) {
  const s = useShop(),
    [id, setId] = useState(p.skus.find((k) => k.available > 0)?.id ?? 0),
    [qty, setQty] = useState(1),
    [note, setNote] = useState("");
  const sku = p.skus.find((k) => k.id === id),
    old = s.cart.items.find((i) => i.skuId === id),
    max = Math.min(99, sku?.available ?? 0) - (old?.quantity ?? 0);
  return (
    <Overlay title="选一份喜欢的" close={() => s.setProduct(null)}>
      <FoodImage
        className="dish-cover"
        productId={p.id}
        image={p.image}
        name={p.name}
      />
      <h2>{p.name}</h2>
      <p>{p.description}</p>
      <small>
        {p.ingredientsKnown
          ? "配料 · " + p.ingredients?.join("、")
          : p.tags.join(" · ")}
      </small>
      <Selector
        product={p}
        skuId={id}
        onChange={(v) => {
          setId(v);
          setQty(1);
        }}
      />
      <label>
        餐品备注
        <Textarea
          value={note}
          maxLength={160}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="chip-row">
        {["少葱", "不放香菜", "酱汁分装", "不要餐具"].map((x) => (
          <button
            key={x}
            onClick={() =>
              setNote((v) =>
                v.includes(x)
                  ? v
                  : [v, x].filter(Boolean).join("、").slice(0, 160),
              )
            }
          >
            {x}
          </button>
        ))}
      </div>
      <footer className="sku-footer">
        <QuantityStepper min={1} max={max} value={qty} onChange={setQty} />
        <button
          className="primary"
          aria-label="加入购物车"
          disabled={s.busy || !sku || qty > max}
          onClick={() =>
            s.cross(p.storeId, async () => {
              await s.change(
                id,
                (old?.quantity ?? 0) + qty,
                note,
                s.cart.storeId !== p.storeId,
              );
              s.setProduct(null);
              s.setNotice("已加入购物车");
            })
          }
        >
          加入购物车 {money((sku?.price ?? 0) * qty)}
        </button>
      </footer>
    </Overlay>
  );
}
