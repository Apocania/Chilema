import { Switch } from "@/components/ui/Switch";
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleAlert,
  ClipboardList,
  LoaderCircle,
  Package,
  Settings,
} from "lucide-react";
import { api, ApiError, money } from "@/lib/api";
import type { MerchantStore, User } from "@/types";
import { FoodImage } from "@/components/common/FoodImage";
import { useNavigate, useParams } from "react-router";
import MerchantOrders from "@/features/merchant/MerchantOrders";
import MerchantCatalogPanel from "@/features/merchant/MerchantCatalog";
import MerchantSettings from "@/features/merchant/MerchantSettings";
import "@/styles/merchant.css";
type TabId = "orders" | "catalog" | "settings";
export default function MerchantPanel({
  user,
  onStoreChanged,
  onNotice,
}: {
  user: User;
  onStoreChanged: () => Promise<void>;
  onNotice: (message: string) => void;
}) {
  const qc = useQueryClient();
  const route = useParams(),
    navigate = useNavigate();
  const tab: TabId =
    route.tab === "catalog" || route.tab === "settings" ? route.tab : "orders";
  const setTab = (v: TabId) => navigate("/merchant/" + v);
  const [selectedStoreId, setSelectedStoreId] = useState<number>(
    user.merchantStoreIds?.[0] ?? 0,
  );
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    orders: null,
    catalog: null,
    settings: null,
  });

  const storesQuery = useQuery({
    queryKey: ["merchant-stores", user.id],
    queryFn: () => api<MerchantStore[]>("/merchant/stores"),
    refetchInterval: 5000,
  });

  const stores = storesQuery.data ?? [];
  const activeStore =
    stores.find((s) => s.id === selectedStoreId) ?? stores[0] ?? null;
  const activeStoreId = activeStore?.id ?? 0;

  const mutate = async (fn: () => Promise<void>, successMessage: string) => {
    setBusy(true);
    setErrorMessage("");
    try {
      await fn();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["merchant-stores", user.id] }),
        qc.invalidateQueries({ queryKey: ["merchant-orders", user.id] }),
        qc.invalidateQueries({ queryKey: ["merchant-catalog", user.id] }),
        qc.invalidateQueries({ queryKey: ["merchant-audits", user.id] }),
        onStoreChanged(),
      ]);
      onNotice(successMessage);
    } catch (error) {
      const msg =
        error instanceof ApiError ? error.message : "操作未能完成，请稍后重试";
      setErrorMessage(msg);
      onNotice(msg);
    } finally {
      setBusy(false);
    }
  };

  const toggleStoreOpen = () => {
    if (!activeStore) return;
    void mutate(
      async () => {
        await api(`/merchant/stores/${activeStore.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: activeStore.name,
            category: activeStore.category,
            description: activeStore.description,
            open: !activeStore.open,
            deliveryFee: activeStore.deliveryFee,
            packagingFee: activeStore.packagingFee,
            minSpend: activeStore.minSpend,
            discountThreshold: activeStore.discountThreshold,
            discountAmount: activeStore.discountAmount,
            etaMinutes: activeStore.etaMinutes,
            fulfillmentMode: "MERCHANT",
          }),
        });
      },
      activeStore.open ? "店铺已设为休息中" : "店铺已恢复营业",
    );
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, current: TabId) => {
    const order: TabId[] = ["orders", "catalog", "settings"];
    const idx = order.indexOf(current);
    let next: TabId | null = null;
    if (e.key === "ArrowRight") next = order[(idx + 1) % order.length];
    if (e.key === "ArrowLeft")
      next = order[(idx - 1 + order.length) % order.length];
    if (e.key === "Home") next = order[0];
    if (e.key === "End") next = order[order.length - 1];
    if (!next) return;
    e.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  if (storesQuery.isPending) {
    return (
      <div className="merchant-shell">
        <div className="merchant-empty">
          <LoaderCircle className="spin" size={24} />
          <p>正在读取商家店铺信息…</p>
        </div>
      </div>
    );
  }

  if (storesQuery.isError || !activeStore) {
    return (
      <div className="merchant-shell">
        <div className="merchant-empty">
          <CircleAlert size={24} />
          <p>
            {storesQuery.isError
              ? "商家店铺数据暂时无法读取"
              : "当前账号暂未绑定可管理的店铺"}
          </p>
        </div>
      </div>
    );
  }

  const tabProps = { activeStore, user, busy, mutate, setErrorMessage };
  return (
    <div className="merchant-shell">
      <section className="merchant-topbar" aria-label="商家店铺概览">
        <div className="merchant-identity">
          <div className="merchant-thumb">
            <FoodImage
              image={activeStore.image}
              storeId={activeStore.id}
              name={activeStore.name}
            />
          </div>
          <div className="merchant-title-group">
            <div className="merchant-title-row">
              <h1>{activeStore.name}</h1>
              {stores.length > 1 && (
                <select
                  className="merchant-store-select"
                  aria-label="切换管理店铺"
                  value={activeStore.id}
                  onChange={(e) => setSelectedStoreId(Number(e.target.value))}
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
              <span
                className={`merchant-badge ${activeStore.open ? "open" : "closed"}`}
              >
                {activeStore.open ? "营业中" : "已打烊"}
              </span>
            </div>
            <div className="merchant-meta-line">
              <span>{activeStore.category}</span>
              <span>起送 {money(activeStore.minSpend)}</span>
              <span>配送 {money(activeStore.deliveryFee)}</span>
              <span>包装 {money(activeStore.packagingFee)}/件</span>
              <span>预计 {activeStore.etaMinutes} 分钟</span>
            </div>
          </div>
        </div>
        <div className="merchant-controls">
          <label className="shop-status-switch">
            <Switch
              checked={activeStore.open}
              aria-label="营业状态"
              disabled={busy}
              onCheckedChange={toggleStoreOpen}
            />
            {activeStore.open ? "营业中" : "已打烊"}
          </label>
        </div>
      </section>

      <section className="merchant-stats-strip" aria-label="经营实时计数">
        <div
          className={`merchant-stat-cell ${activeStore.stats.pendingAccept > 0 ? "urgent" : ""}`}
        >
          <span>待接单</span>
          <strong>{activeStore.stats.pendingAccept}</strong>
        </div>
        <div className="merchant-stat-cell">
          <span>备餐与配送中</span>
          <strong>{activeStore.stats.inProgress}</strong>
        </div>
        <div className="merchant-stat-cell">
          <span>累计已支付单</span>
          <strong>{activeStore.stats.paidOrders}</strong>
        </div>
        <div className="merchant-stat-cell">
          <span>累计成交额</span>
          <strong>{money(activeStore.stats.paidRevenue)}</strong>
        </div>
      </section>

      {errorMessage && (
        <div className="merchant-error-inline" role="alert">
          {errorMessage}
        </div>
      )}

      <div
        className="merchant-tablist"
        role="tablist"
        aria-label="商家工作台模块"
      >
        <button
          ref={(el) => {
            tabRefs.current.orders = el;
          }}
          type="button"
          role="tab"
          id="merchant-tab-orders"
          aria-selected={tab === "orders"}
          className="merchant-tab"
          onClick={() => setTab("orders")}
          onKeyDown={(e) => handleTabKeyDown(e, "orders")}
        >
          <ClipboardList size={16} />
          订单处理
          {activeStore.stats.pendingAccept > 0 && (
            <span className="merchant-tab-count">
              {activeStore.stats.pendingAccept}
            </span>
          )}
        </button>
        <button
          ref={(el) => {
            tabRefs.current.catalog = el;
          }}
          type="button"
          role="tab"
          id="merchant-tab-catalog"
          aria-selected={tab === "catalog"}
          className="merchant-tab"
          onClick={() => setTab("catalog")}
          onKeyDown={(e) => handleTabKeyDown(e, "catalog")}
        >
          <Package size={16} />
          菜单与库存
        </button>
        <button
          ref={(el) => {
            tabRefs.current.settings = el;
          }}
          type="button"
          role="tab"
          id="merchant-tab-settings"
          aria-selected={tab === "settings"}
          className="merchant-tab"
          onClick={() => setTab("settings")}
          onKeyDown={(e) => handleTabKeyDown(e, "settings")}
        >
          <Settings size={16} />
          店铺设置与审计
        </button>
      </div>

      {tab === "orders" ? (
        <MerchantOrders key={activeStore.id} {...tabProps} />
      ) : tab === "catalog" ? (
        <MerchantCatalogPanel key={activeStore.id} {...tabProps} />
      ) : (
        <MerchantSettings key={activeStore.id} {...tabProps} />
      )}
    </div>
  );
}
