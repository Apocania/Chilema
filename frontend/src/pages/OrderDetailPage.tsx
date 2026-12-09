import { useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, money, timestamp, transaction } from "@/lib/api";
import { useShop } from "@/features/cart/ShopContext";
import {
  FulfillmentStepper,
  orderStatus,
} from "@/features/orders/FulfillmentStepper";
import { ReorderButton } from "@/features/orders/ReorderButton";
import { SimulatedDeliveryMap } from "@/features/orders/SimulatedDeliveryMap";
import { EmptyState } from "@/components/common/EmptyState";
import { Fees } from "@/features/checkout/CheckoutFees";
import { Countdown } from "@/components/common/Countdown";
import type { Order } from "@/types";
export default function OrderDetailPage() {
  const s = useShop(),
    { orderId } = useParams(),
    key = ["order", s.user?.id, orderId];
  const query = useQuery({
      queryKey: key,
      queryFn: ({ signal }) => api<Order>("/orders/" + orderId, { signal }),
      refetchInterval: 3000,
    }),
    o = query.data;
  if (query.isError)
    return (
      <EmptyState retry={() => void query.refetch()}>
        无法读取订单详情
      </EmptyState>
    );
  if (!o) return <div className="skeleton" />;
  async function act(order: Order, pay: boolean) {
    await s.run(async () => {
      const result = await transaction<Order>(
        s.user!.id,
        pay ? "PAY_ORDER" : "CANCEL_ORDER",
        "/orders/" + order.id + (pay ? "/payments" : "/cancellations"),
        order.id,
      );
      s.qc.setQueryData(key, result);
      await s.refresh();
    });
  }
  return (
    <section className="detail-page" aria-label="订单详情">
      <button
        className="back"
        aria-label="关闭"
        onClick={() => s.navigate("/orders")}
      >
        ← 我的订单
      </button>
      <div className="section-title">
        <h1>订单详情</h1>
        <span className="status">{orderStatus(o)}</span>
      </div>
      <div className="checkout-grid">
        <div className="stack">
          <div className="surface">
            <FulfillmentStepper order={o} />
            {o.paymentState === "PAID" && <SimulatedDeliveryMap order={o} />}
          </div>
          <section className="surface">
            <small>订单号 {o.id}</small>
            <h2>{o.snapshot.storeName}</h2>
            <p>
              {o.snapshot.address.recipient} · {o.snapshot.address.detail}
            </p>
            {o.snapshot.items.map((i) => (
              <div className="meal-line" key={i.skuId}>
                <div>
                  <b>{i.name}</b>
                  <small>
                    {i.skuName} × {i.quantity} {i.note}
                  </small>
                </div>
                <strong>{money(i.price * i.quantity)}</strong>
              </div>
            ))}
          </section>
          <section className="surface">
            <h2>订单动态</h2>
            <ol className="timeline">
              {o.history?.map((h, i) => (
                <li key={i}>
                  <strong>{h.description}</strong>
                  <small>{timestamp(h.at)}</small>
                </li>
              ))}
            </ol>
          </section>
        </div>
        <aside className="surface checkout-cost">
          <h2>订单费用</h2>
          <Fees snapshot={o.snapshot} />
          {o.paymentState === "PENDING" && (
            <>
              <p>
                付款剩余 <Countdown until={o.expiresAt} />
              </p>
              <p>
                钱包余额{" "}
                {s.wallet.data ? money(s.wallet.data.balance) : "读取中"}
              </p>
              <button
                className="primary full"
                disabled={s.busy || !!s.recovery}
                onClick={() => void act(o, true)}
              >
                钱包支付 {money(o.total)}
              </button>
            </>
          )}
          {o.paymentState === "PAID" && (
            <p>
              <b>已通过模拟钱包支付</b>
              <small>
                {o.deliveryMode === "RIDER"
                  ? "由门店出餐，骑手交接配送"
                  : "该订单使用模拟配送"}
              </small>
            </p>
          )}
          {(o.paymentState === "PENDING" ||
            (o.paymentState === "PAID" &&
              o.fulfillmentState === "NOT_STARTED")) && (
            <button
              className="secondary full"
              disabled={s.busy || !!s.recovery}
              onClick={() => void act(o, false)}
            >
              {o.paymentState === "PAID" ? "取消订单并退款" : "取消订单"}
            </button>
          )}
          <ReorderButton order={o} />
        </aside>
      </div>
    </section>
  );
}
