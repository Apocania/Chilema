import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChefHat,
  Flame,
  Package,
  Plus,
  Settings,
  Truck,
} from "lucide-react";
import { api, money, timestamp } from "@/lib/api";
import { FoodImage } from "@/components/common/FoodImage";
import type { MerchantAnalytics, Order } from "@/types";
import type { MerchantTabProps } from "./shared";
import { MerchantTrendChart } from "./MerchantTrendChart";

export default function MerchantOverview({
  activeStore,
  user,
  busy,
  mutate,
  analytics,
  analyticsLoading,
  onNavigateTab,
}: MerchantTabProps & {
  analytics?: MerchantAnalytics;
  analyticsLoading: boolean;
  onNavigateTab: (tab: "orders" | "catalog" | "settings") => void;
}) {
  const urgentQuery = useQuery({
    queryKey: ["merchant-orders", user.id, activeStore.id, "ALL"],
    queryFn: () =>
      api<Order[]>(`/merchant/stores/${activeStore.id}/orders?status=ALL`),
    enabled: activeStore.id > 0,
    refetchInterval: 4000,
  });

  const actionQueue = (urgentQuery.data ?? [])
    .filter(
      (o) =>
        o.paymentState === "PAID" &&
        (o.fulfillmentState === "NOT_STARTED" ||
          o.fulfillmentState === "ACCEPTED" ||
          o.fulfillmentState === "PREPARING" ||
          !!o.deliveryIssue),
    )
    .sort((a, b) => Number(!!b.deliveryIssue) - Number(!!a.deliveryIssue))
    .slice(0, 5);

  const topProducts = analytics?.topProducts ?? [];

  return (
    <div
      role="tabpanel"
      aria-labelledby="merchant-tab-overview"
      className="merchant-overview"
    >
      <div className="merchant-overview-grid">
        <section className="merchant-card" aria-label="紧急待办订单">
          <div className="merchant-card-head">
            <div>
              <h2>
                <Flame size={18} />
                即时待办队列
              </h2>
              <p className="muted">待接单、制作中与骑手异常单可在此一键推进</p>
            </div>
            <button
              type="button"
              className="merchant-link-btn"
              onClick={() => onNavigateTab("orders")}
            >
              全部订单
              <ArrowRight size={14} />
            </button>
          </div>

          {urgentQuery.isPending ? (
            <div className="skeleton" style={{ minHeight: 150 }} />
          ) : actionQueue.length === 0 ? (
            <div className="merchant-all-clear">
              <CheckCircle2 size={28} />
              <strong>当前没有积压订单</strong>
              <p>新付款订单将自动浮现在这里，随时准备接单。</p>
              <button
                type="button"
                className="merchant-btn-secondary"
                onClick={() => onNavigateTab("orders")}
              >
                查看历史订单
              </button>
            </div>
          ) : (
            <div className="merchant-queue-list">
              {actionQueue.map((order) => {
                const isIssue = !!order.deliveryIssue;
                const nextAction =
                  order.fulfillmentState === "NOT_STARTED"
                    ? {
                        label: "确认接单",
                        endpoint: "accept",
                        msg: `已接单 #${order.id.slice(0, 8)}`,
                        Icon: Check,
                      }
                    : order.fulfillmentState === "ACCEPTED"
                      ? {
                          label: "开始备餐",
                          endpoint: "prepare",
                          msg: `已开始备餐 #${order.id.slice(0, 8)}`,
                          Icon: ChefHat,
                        }
                      : order.fulfillmentState === "PREPARING"
                        ? {
                            label: "确认出餐",
                            endpoint: "dispatch",
                            msg: "已出餐，等待骑手领取",
                            Icon: Truck,
                          }
                        : null;
                return (
                  <div
                    key={order.id}
                    className={`merchant-queue-item ${isIssue ? "is-issue" : ""}`}
                  >
                    <div className="merchant-queue-thumbs">
                      {order.snapshot.items.slice(0, 2).map((item) => (
                        <div className="merchant-mini-thumb" key={item.skuId}>
                          <FoodImage
                            productId={item.productId}
                            name={item.name}
                            image={item.image}
                          />
                        </div>
                      ))}
                    </div>
                    <div className="merchant-queue-info">
                      <div className="merchant-queue-title">
                        <strong>#{order.id.slice(0, 8)}</strong>
                        <span>{money(order.total)}</span>
                        <small>{timestamp(order.paidAt ?? order.createdAt)}</small>
                      </div>
                      <p>
                        {order.snapshot.items
                          .map((i) => `${i.name} ×${i.quantity}`)
                          .join("、")}
                      </p>
                      {isIssue && (
                        <span className="merchant-issue-chip">
                          <AlertTriangle size={12} /> 骑手上报：
                          {order.deliveryIssue}
                        </span>
                      )}
                    </div>
                    <div className="merchant-queue-cta">
                      {isIssue ? (
                        <button
                          type="button"
                          className="merchant-btn-danger"
                          onClick={() => onNavigateTab("orders")}
                        >
                          立即处理
                        </button>
                      ) : nextAction ? (
                        <button
                          type="button"
                          className="merchant-btn-primary"
                          disabled={busy || order.deliveryMode !== "RIDER"}
                          onClick={() =>
                            void mutate(async () => {
                              await api(
                                `/merchant/stores/${activeStore.id}/orders/${order.id}/${nextAction.endpoint}`,
                                { method: "POST" },
                              );
                            }, nextAction.msg)
                          }
                        >
                          <nextAction.Icon size={14} />
                          {nextAction.label}
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="merchant-card" aria-label="本店人气招牌榜">
          <div className="merchant-card-head">
            <div>
              <h2>
                <Package size={18} />
                人气招牌与库存健康
              </h2>
              <p className="muted">近 30 天真实售出份数与实时可售库存</p>
            </div>
            <button
              type="button"
              className="merchant-link-btn"
              onClick={() => onNavigateTab("catalog")}
            >
              管理菜单
              <ArrowRight size={14} />
            </button>
          </div>

          {analyticsLoading && !topProducts.length ? (
            <div className="skeleton" style={{ minHeight: 150 }} />
          ) : topProducts.length === 0 ? (
            <div className="merchant-all-clear">
              <Package size={26} />
              <strong>尚未上架招牌菜品</strong>
              <button
                type="button"
                className="merchant-btn-primary"
                onClick={() => onNavigateTab("catalog")}
              >
                <Plus size={14} /> 立即新增菜品
              </button>
            </div>
          ) : (
            <div className="merchant-top-list">
              {topProducts.map((p, idx) => (
                <div className="merchant-top-row" key={p.id}>
                  <span className={`merchant-rank ${idx < 3 ? "top" : ""}`}>
                    {idx + 1}
                  </span>
                  <div className="merchant-mini-thumb">
                    <FoodImage
                      productId={p.id}
                      name={p.name}
                      image={p.image}
                    />
                  </div>
                  <div className="merchant-top-copy">
                    <strong>{p.name}</strong>
                    <small>
                      {p.category} · {money(p.minPrice)} 起 · 30日售 {p.sales30d}{" "}
                      份
                    </small>
                  </div>
                  <span
                    className={`merchant-stock-pill ${p.lowStock ? "low" : ""}`}
                  >
                    {p.totalAvailable === 0
                      ? "已售罄"
                      : p.lowStock
                        ? `库存紧 · ${p.totalAvailable}`
                        : `余 ${p.totalAvailable}`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <MerchantTrendChart
        points={analytics?.dailyTrend ?? []}
        loading={analyticsLoading}
      />

      <section className="merchant-shortcuts" aria-label="快捷经营入口">
        <button
          type="button"
          className="merchant-shortcut-card"
          onClick={() => onNavigateTab("catalog")}
        >
          <Plus size={18} />
          <div>
            <strong>上架新招牌菜</strong>
            <small>从高清美食图库选图并配置分量/口味组合</small>
          </div>
          <ArrowRight size={15} />
        </button>
        <button
          type="button"
          className="merchant-shortcut-card"
          onClick={() => onNavigateTab("settings")}
        >
          <Settings size={18} />
          <div>
            <strong>店铺装修与实时预览</strong>
            <small>修改店招、满减策略与取餐点，实时看顾客效果</small>
          </div>
          <ArrowRight size={15} />
        </button>
      </section>
    </div>
  );
}
