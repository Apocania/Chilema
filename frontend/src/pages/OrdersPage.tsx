import { useState } from "react";
import { useShop } from "@/features/cart/ShopContext";
import {
  FulfillmentStepper,
  orderStatus,
} from "@/features/orders/FulfillmentStepper";
import { ReorderButton } from "@/features/orders/ReorderButton";
import { FoodImage } from "@/components/common/FoodImage";
import { Overlay } from "@/components/ui/Overlay";
import type { Order } from "@/types";
import { EmptyState } from "@/components/common/EmptyState";
import { money, timestamp } from "@/lib/api";
export default function OrdersPage() {
  const s = useShop(),
    [tab, setTab] = useState("全部"),
    [previewId, setPreviewId] = useState<Order["id"] | null>(null);
  const preview = s.orders.data?.find((order) => order.id === previewId);
  const rows = (s.orders.data ?? []).filter(
    (o) =>
      tab === "全部" ||
      (tab === "进行中" &&
        o.paymentState === "PAID" &&
        o.fulfillmentState !== "COMPLETED") ||
      (tab === "待付款" && o.paymentState === "PENDING") ||
      (tab === "已完成" && o.fulfillmentState === "COMPLETED") ||
      (tab === "已退款/关闭" &&
        ["REFUNDED", "CLOSED"].includes(o.paymentState)),
  );
  return (
    <section className="orders-page">
      <h1>我的订单</h1>
      <div className="chip-row" role="tablist">
        {["全部", "进行中", "待付款", "已完成", "已退款/关闭"].map((t) => (
          <button
            role="tab"
            aria-selected={tab === t}
            key={t}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {s.orders.isPending ? (
        <div className="skeleton" />
      ) : s.orders.isError ? (
        <EmptyState retry={() => void s.orders.refetch()}>
          订单暂不可用
        </EmptyState>
      ) : !rows.length ? (
        <EmptyState>当前没有订单</EmptyState>
      ) : (
        rows.map((o) => (
          <article className="surface order-list-card" key={o.id}>
            <button
              className="order-row"
              onClick={() => s.navigate("/orders/" + o.id)}
            >
              <header>
                <h2>{o.snapshot.storeName}</h2>
                <span className="status">{orderStatus(o)}</span>
              </header>
              <div className="order-thumbs">
                {o.snapshot.items.slice(0, 3).map((i) => (
                  <FoodImage
                    key={i.skuId}
                    productId={i.productId}
                    image={i.image}
                    name={i.name}
                  />
                ))}
                <span>
                  共 {o.snapshot.items.reduce((q, i) => q + i.quantity, 0)} 件
                </span>
              </div>
              <footer>
                <small>{timestamp(o.createdAt)}</small>
                <b>{money(o.total)}</b>
              </footer>
            </button>
            <div className="order-actions">
              <button className="secondary" onClick={() => setPreviewId(o.id)}>
                快速预览
              </button>
              {o.paymentState === "PENDING" && (
                <button
                  className="primary"
                  onClick={() => s.navigate("/orders/" + o.id)}
                >
                  去支付
                </button>
              )}
              <ReorderButton order={o} />
            </div>
          </article>
        ))
      )}
      {preview && (
        <Overlay title="订单预览" close={() => setPreviewId(null)}>
          <div className="row-between">
            <h3>{preview.snapshot.storeName}</h3>
            <span className="status">{orderStatus(preview)}</span>
          </div>
          <FulfillmentStepper order={preview} />
          {preview.snapshot.items.map((item) => (
            <div className="meal-line" key={item.skuId}>
              <FoodImage
                productId={item.productId}
                image={item.image}
                name={item.name}
              />
              <div>
                <b>{item.name}</b>
                <small>
                  {item.skuName} × {item.quantity} {item.note}
                </small>
              </div>
              <strong>{money(item.price * item.quantity)}</strong>
            </div>
          ))}
          <p>
            订单合计 <b>{money(preview.total)}</b>
          </p>
          <button
            className="primary full"
            onClick={() => s.navigate("/orders/" + preview.id)}
          >
            查看完整订单
          </button>
        </Overlay>
      )}
    </section>
  );
}
