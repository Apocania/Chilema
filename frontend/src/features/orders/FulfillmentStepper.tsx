import { deliveryLabel } from "@/lib/delivery";
import type { Order } from "@/types";
const states = [
  "NOT_STARTED",
  "ACCEPTED",
  "PREPARING",
  "DELIVERING",
  "COMPLETED",
];
export function orderStatus(order: Order) {
  return (
    (
      {
        PENDING: "等待付款",
        REFUNDED: "已退款",
        CLOSED: "订单已关闭",
      } as Record<string, string>
    )[order.paymentState] ??
    deliveryLabel(order) ??
    (
      {
        NOT_STARTED: "等待店铺接单",
        ACCEPTED: "店铺已接单",
        PREPARING: "正在备餐",
        READY_FOR_PICKUP: "已出餐，等待骑手",
        DELIVERING: "配送途中",
        COMPLETED: "已送达",
      } as Record<string, string>
    )[order.fulfillmentState] ??
    order.fulfillmentState
  );
}
export function FulfillmentStepper({ order }: { order: Order }) {
  if (["REFUNDED", "CLOSED"].includes(order.paymentState))
    return (
      <div className="terminal-state">
        {order.paymentState === "REFUNDED"
          ? "款项已退回模拟钱包"
          : "此订单已关闭"}
      </div>
    );
  const index =
    order.fulfillmentState === "READY_FOR_PICKUP"
      ? 2
      : Math.max(0, states.indexOf(order.fulfillmentState));
  return (
    <ol className="fulfill-steps">
      {["已下单", "商家接单", "后厨备餐", "骑手配送", "已送达"].map((x, i) => (
        <li
          data-done={i <= index}
          aria-current={i === index ? "step" : undefined}
          key={x}
        >
          <b>{i + 1}</b>
          {x}
        </li>
      ))}
    </ol>
  );
}
