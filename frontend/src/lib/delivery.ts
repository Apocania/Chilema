import type { Order } from "@/types";

export function deliveryLabel(
  order?: Pick<
    Order,
    "deliverySummary" | "fulfillmentState" | "deliveryMode"
  > | null,
) {
  if (
    order?.deliveryMode === "SIMULATED" &&
    order.fulfillmentState === "COMPLETED"
  )
    return "已模拟送达";
  if (order?.deliveryMode !== "RIDER") return null;
  if (order.deliverySummary?.hasIssue) return "配送异常处理中";
  switch (order.deliverySummary?.status) {
    case "OPEN":
      return "已出餐，等待骑手";
    case "ASSIGNED":
      return "骑手正在前往取餐";
    case "PICKED_UP":
      return "骑手已取餐，配送中";
    case "DELIVERED":
      return "骑手已送达";
    default:
      return null;
  }
}
