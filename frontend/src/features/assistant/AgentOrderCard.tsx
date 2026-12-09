import { useEffect, useState } from "react";
import { Clock, Check } from "lucide-react";
import { money } from "@/lib/api";
import { deliveryLabel } from "@/lib/delivery";
import { FoodImage } from "@/components/common/FoodImage";
import { Countdown } from "@/components/common/Countdown";
import { Fees } from "@/features/checkout/CheckoutFees";
import { useShop } from "@/features/cart/ShopContext";
import { fulfillment, type Card } from "./model";
import { useAssistant } from "./useAssistantSession";
export function AgentOrderCard({ card }: { card: Card }) {
  const { staleCards, acting, action, setInput, composer } = useAssistant();
  const shop = useShop();
  const onOrder = (id: string) => {
    shop.setSheet(null);
    shop.navigate("/orders/" + id);
  };
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, Date.parse(card.expiresAt) - Date.now()) + 10,
    );
    return () => clearTimeout(t);
  }, [card.expiresAt]);

  const expired =
    card.status === "EXPIRED" ||
    (card.status === "QUOTED" && new Date(card.expiresAt).getTime() <= now);
  const editable =
    card.status === "QUOTED" && !expired && !staleCards.has(card.cardId);
  return (
    <article
      className="agent-order-card"
      key={card.cardId}
      data-testid="agent-order-card"
    >
      <header>
        <span className="agent-store-mark">
          <FoodImage
            storeId={card.snapshot.storeId}
            name={card.snapshot.storeName}
          />
        </span>
        <div>
          <h3>{card.snapshot.storeName}</h3>
          {typeof card.budget === "number" && (
            <small className="budget-badge">
              {card.snapshot.fees.total <= card.budget ? "预算内" : "超出预算"}{" "}
              · 上限 {money(card.budget)}
            </small>
          )}
          <small>
            {card.order?.paymentState === "PAID"
              ? "付款成功"
              : card.status === "SUPERSEDED"
                ? "已被新方案替代"
                : expired
                  ? "报价已过期"
                  : "为你准备的选餐方案"}
          </small>
        </div>
        {card.order?.paymentState === "PAID" && <Check size={21} />}
      </header>
      <div className="agent-dishes">
        {card.snapshot.items.map((item) => (
          <div key={item.skuId}>
            <FoodImage
              image={item.image}
              productId={item.productId}
              name={item.name}
            />
            <div>
              <strong>{item.name}</strong>
              <small>
                {item.skuName} × {item.quantity}
                {item.note && ` · ${item.note}`}
              </small>
            </div>
            <b>{money(item.price * item.quantity)}</b>
          </div>
        ))}
      </div>
      {card.reason && <p className="agent-reason">{card.reason}</p>}
      {card.snapshot.appliedCoupon && (
        <p className="agent-coupon">
          {card.snapshot.appliedCoupon.name} · 满{" "}
          {money(card.snapshot.appliedCoupon.threshold)} 减{" "}
          {money(card.snapshot.appliedCoupon.discount)}
        </p>
      )}
      <Fees snapshot={card.snapshot} />
      <p className="agent-delivery">
        配送至 {card.snapshot.address.label} · {card.snapshot.address.detail}
      </p>
      <p className="agent-delivery">
        <Clock size={13} />
        预计约 {card.snapshot.etaMinutes} 分钟 · 模拟
      </p>
      {card.orderId ? (
        <>
          <p className="agent-paid">
            {card.order?.paymentState === "REFUNDED"
              ? "已退款"
              : (deliveryLabel(card.order) ??
                fulfillment[card.order?.fulfillmentState ?? ""] ??
                "订单状态已更新")}
          </p>
          <button
            className="primary full"
            onClick={() => onOrder(card.orderId!)}
          >
            查看订单
          </button>
        </>
      ) : (
        <>
          {editable && (
            <div className="agent-card-actions">
              <button
                className="secondary"
                disabled={!!acting}
                onClick={() => {
                  setInput("帮我调整这个选餐方案：");
                  composer.current?.focus();
                }}
              >
                换菜 / 换券
              </button>
              <button
                className="primary"
                disabled={!!acting}
                onClick={() => void action(card, "pay")}
              >
                {acting === card.cardId
                  ? "正在核实…"
                  : `确认并支付 ${money(card.snapshot.fees.total)}`}
              </button>
            </div>
          )}
          {(expired || staleCards.has(card.cardId)) &&
            card.status !== "SUPERSEDED" && (
              <>
                <button
                  className="secondary full"
                  disabled={!!acting}
                  onClick={() => void action(card, "refresh")}
                >
                  重新核价
                </button>
                <button
                  className="text-button full"
                  onClick={() => {
                    setInput("帮我调整这个选餐方案：");
                    composer.current?.focus();
                  }}
                >
                  换一个方案
                </button>
              </>
            )}
          {editable && (
            <small className="agent-expiry">
              报价剩余 <Countdown until={card.expiresAt} /> · 尚未锁定库存
            </small>
          )}
        </>
      )}
    </article>
  );
}
