import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChefHat, MapPin, RefreshCw, Truck } from "lucide-react";
import { api, money, timestamp } from "@/lib/api";
import { FoodImage } from "@/components/common/FoodImage";
import type { Order } from "@/types";
import { deliveryLabel } from "@/lib/delivery";
import type { MerchantTabProps } from "./shared";
type OrderFilter = "ALL" | "PENDING_ACCEPT" | "ACTIVE" | "COMPLETED";

const ORDER_STATE_LABEL: Record<string, string> = {
  PENDING: "待买家付款",
  NOT_STARTED: "待接单",
  ACCEPTED: "已接单",
  PREPARING: "备餐中",
  READY_FOR_PICKUP: "已出餐，等待骑手",
  DELIVERING: "配送中",
  COMPLETED: "已送达",
  CLOSED: "超时/已关闭",
  REFUNDED: "买家已取消退款",
};

export default function MerchantOrders({
  activeStore,
  user,
  busy,
  mutate,
  setErrorMessage,
}: MerchantTabProps) {
  const activeStoreId = activeStore.id;
  const [orderFilter, setOrderFilter] = useState<OrderFilter>("ALL");
  const ordersQuery = useQuery({
    queryKey: ["merchant-orders", user.id, activeStoreId, orderFilter],
    queryFn: () =>
      api<Order[]>(
        `/merchant/stores/${activeStoreId}/orders?status=${orderFilter}`,
      ),
    enabled: activeStoreId > 0,
    refetchInterval: 3000,
  });

  return (
    <div
      role="tabpanel"
      aria-labelledby="merchant-tab-orders"
      className="merchant-panel-box"
    >
      <div className="merchant-toolbar">
        <div className="merchant-filters" role="group" aria-label="订单筛选">
          {(
            [
              ["ALL", "全部订单"],
              ["PENDING_ACCEPT", "待接单"],
              ["ACTIVE", "备餐与配送"],
              ["COMPLETED", "已完成 / 已取消"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="merchant-chip"
              aria-pressed={orderFilter === value}
              onClick={() => setOrderFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="merchant-btn-secondary"
          onClick={() => void ordersQuery.refetch()}
        >
          <RefreshCw size={14} />
          刷新订单
        </button>
      </div>

      {ordersQuery.isPending ? (
        <div className="merchant-empty">正在读取本店订单…</div>
      ) : (ordersQuery.data ?? []).length === 0 ? (
        <div className="merchant-empty">当前筛选条件下暂无订单。</div>
      ) : (
        <div className="merchant-order-list">
          {[...(ordersQuery.data ?? [])]
            .sort(
              (a, b) => Number(!!b.deliveryIssue) - Number(!!a.deliveryIssue),
            )
            .map((order) => {
              const stateKey =
                order.paymentState === "PAID"
                  ? order.fulfillmentState
                  : order.paymentState;
              return (
                <article
                  className="merchant-order-row"
                  data-stage={order.fulfillmentState}
                  data-issue={!!order.deliveryIssue}
                  key={order.id}
                >
                  <div>
                    <div className="merchant-order-head">
                      <span
                        className={`merchant-badge ${order.paymentState === "PAID" ? "open" : "closed"}`}
                      >
                        {deliveryLabel(order) ??
                          ORDER_STATE_LABEL[stateKey] ??
                          stateKey}
                      </span>
                      <span className="merchant-order-id">
                        #{order.id.slice(0, 8)}
                      </span>
                      <span className="merchant-order-time">
                        下单 {timestamp(order.createdAt)}
                        {order.paidAt
                          ? ` · 付款 ${timestamp(order.paidAt)}`
                          : ""}
                      </span>
                    </div>
                    {order.deliverySummary?.readyAt && (
                      <p className="merchant-order-time">
                        {order.deliverySummary.status === "OPEN"
                          ? "等待领取 " +
                            Math.max(
                              0,
                              Math.floor(
                                (Date.now() -
                                  Date.parse(order.deliverySummary.readyAt)) /
                                  60000,
                              ),
                            ) +
                            " 分钟"
                          : "出餐 " + timestamp(order.deliverySummary.readyAt)}
                        {order.deliverySummary.claimedAt &&
                          " · 领取 " +
                            timestamp(order.deliverySummary.claimedAt)}
                        {order.deliverySummary.pickedUpAt &&
                          " · 取餐 " +
                            timestamp(order.deliverySummary.pickedUpAt)}
                        {order.deliverySummary.deliveredAt &&
                          " · 送达 " +
                            timestamp(order.deliverySummary.deliveredAt)}
                      </p>
                    )}
                    {order.deliveryTaskId && (
                      <details>
                        <summary>
                          交接编号 · {order.deliveryTaskId.slice(0, 8)}
                        </summary>
                        <code>{order.deliveryTaskId}</code>
                      </details>
                    )}
                    {order.deliveryIssue && (
                      <form
                        className="merchant-form-panel"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const note = String(
                            new FormData(e.currentTarget).get("note") ?? "",
                          ).trim();
                          if (!note) return;
                          void mutate(async () => {
                            await api(
                              `/merchant/stores/${activeStoreId}/orders/${order.id}/delivery-issues/${order.deliveryTaskId}/resolve`,
                              {
                                method: "POST",
                                headers: {
                                  "Idempotency-Key": crypto.randomUUID(),
                                },
                                body: JSON.stringify({
                                  expectedVersion:
                                    order.deliverySummary?.version,
                                  note,
                                }),
                              },
                            );
                          }, "配送异常已处理");
                        }}
                      >
                        <strong>骑手上报 · {order.deliveryIssue}</strong>
                        <label>
                          处理结果
                          <input name="note" required maxLength={200} />
                        </label>
                        <button
                          disabled={busy}
                          className="merchant-btn-secondary"
                        >
                          确认恢复配送
                        </button>
                      </form>
                    )}
                    <div className="merchant-order-items">
                      {order.snapshot.items.map((item) => (
                        <div className="merchant-order-item kds-item" key={item.skuId}>
                          <div className="merchant-order-thumb">
                            <FoodImage
                              productId={item.productId}
                              name={item.name}
                              image={item.image}
                            />
                          </div>
                          <span>
                            <strong>{item.name}</strong>
                            <small>
                              {item.skuName} ×{item.quantity} ·{" "}
                              {money(item.price * item.quantity)}
                            </small>
                            {item.note && (
                              <em className="merchant-note-pill">
                                备注：{item.note}
                              </em>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="merchant-order-addr">
                      <MapPin size={14} />
                      <span>
                        {order.snapshot.address.recipient} ·{" "}
                        {order.snapshot.address.detail}
                      </span>
                    </div>
                  </div>
                  <div className="merchant-order-actions">
                    <span className="merchant-order-total">
                      {money(order.total)}
                    </span>
                    {order.paymentState === "PAID" &&
                      order.fulfillmentState === "NOT_STARTED" && (
                        <button
                          type="button"
                          className="merchant-btn-primary"
                          disabled={busy || order.deliveryMode !== "RIDER"}
                          onClick={() =>
                            void mutate(
                              async () => {
                                await api(
                                  `/merchant/stores/${activeStore.id}/orders/${order.id}/accept`,
                                  { method: "POST" },
                                );
                              },
                              `已接单 #${order.id.slice(0, 8)}`,
                            )
                          }
                        >
                          <Check size={15} />
                          确认接单
                        </button>
                      )}
                    {order.paymentState === "PAID" &&
                      order.fulfillmentState === "ACCEPTED" && (
                        <button
                          type="button"
                          className="merchant-btn-primary"
                          disabled={busy || order.deliveryMode !== "RIDER"}
                          onClick={() =>
                            void mutate(
                              async () => {
                                await api(
                                  `/merchant/stores/${activeStore.id}/orders/${order.id}/prepare`,
                                  { method: "POST" },
                                );
                              },
                              `已开始备餐 #${order.id.slice(0, 8)}`,
                            )
                          }
                        >
                          <ChefHat size={15} />
                          开始备餐
                        </button>
                      )}
                    {order.paymentState === "PAID" &&
                      order.fulfillmentState === "PREPARING" && (
                        <button
                          type="button"
                          className="merchant-btn-primary"
                          disabled={busy || order.deliveryMode !== "RIDER"}
                          onClick={() =>
                            void mutate(async () => {
                              await api(
                                `/merchant/stores/${activeStore.id}/orders/${order.id}/dispatch`,
                                { method: "POST" },
                              );
                            }, "已出餐，等待骑手领取")
                          }
                        >
                          <Truck size={15} />
                          确认出餐
                        </button>
                      )}
                  </div>
                </article>
              );
            })}
        </div>
      )}
    </div>
  );
}
