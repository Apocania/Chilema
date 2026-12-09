import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleAlert,
  ClipboardList,
  LayoutDashboard,
  LoaderCircle,
  Package,
  Settings,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { MerchantAnalytics, MerchantStore, User } from "@/types";
import { useNavigate, useParams } from "react-router";
import { MerchantHeroBento } from "@/features/merchant/MerchantHeroBento";
import MerchantOverview from "@/features/merchant/MerchantOverview";
import MerchantOrders from "@/features/merchant/MerchantOrders";
import MerchantCatalogPanel from "@/features/merchant/MerchantCatalog";
import MerchantSettings from "@/features/merchant/MerchantSettings";
import "@/styles/merchant.css";

type TabId = "overview" | "orders" | "catalog" | "settings";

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
  const route = useParams();
  const navigate = useNavigate();
  const tab: TabId =
    route.tab === "orders" ||
    route.tab === "catalog" ||
    route.tab === "settings"
      ? route.tab
      : "overview";
  const setTab = (v: TabId) => navigate("/merchant/" + v);
  const [selectedStoreId, setSelectedStoreId] = useState<number>(
    user.merchantStoreIds?.[0] ?? 0,
  );
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    overview: null,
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

  const analyticsQuery = useQuery({
    queryKey: ["merchant-analytics", user.id, activeStoreId],
    queryFn: () =>
      api<MerchantAnalytics>(
        `/merchant/stores/${activeStoreId}/analytics?days=7`,
      ),
    enabled: activeStoreId > 0,
    refetchInterval: 10000,
  });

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
        qc.invalidateQueries({ queryKey: ["merchant-analytics", user.id] }),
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
            image: activeStore.image,
            open: !activeStore.open,
            autoAccept: !!activeStore.autoAccept,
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

  const toggleAutoAccept = () => {
    if (!activeStore) return;
    const next = !activeStore.autoAccept;
    void mutate(
      async () => {
        await api(`/merchant/stores/${activeStore.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: activeStore.name,
            category: activeStore.category,
            description: activeStore.description,
            image: activeStore.image,
            open: activeStore.open,
            autoAccept: next,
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
      next
        ? "已开启自动接单：顾客付款后将自动进入待备餐"
        : "已关闭自动接单：新订单需手动确认接单",
    );
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, current: TabId) => {
    const order: TabId[] = ["overview", "orders", "catalog", "settings"];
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
      <MerchantHeroBento
        activeStore={activeStore}
        stores={stores}
        analytics={analyticsQuery.data}
        busy={busy}
        onSelectStore={setSelectedStoreId}
        onToggleOpen={toggleStoreOpen}
        onToggleAutoAccept={toggleAutoAccept}
        onGoOrders={() => setTab("orders")}
      />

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
            tabRefs.current.overview = el;
          }}
          type="button"
          role="tab"
          id="merchant-tab-overview"
          aria-selected={tab === "overview"}
          className="merchant-tab"
          onClick={() => setTab("overview")}
          onKeyDown={(e) => handleTabKeyDown(e, "overview")}
        >
          <LayoutDashboard size={16} />
          经营主页
        </button>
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

      {tab === "overview" ? (
        <MerchantOverview
          key={activeStore.id}
          {...tabProps}
          analytics={analyticsQuery.data}
          analyticsLoading={analyticsQuery.isPending}
          onNavigateTab={(next) => setTab(next)}
        />
      ) : tab === "orders" ? (
        <MerchantOrders key={activeStore.id} {...tabProps} />
      ) : tab === "catalog" ? (
        <MerchantCatalogPanel key={activeStore.id} {...tabProps} />
      ) : (
        <MerchantSettings key={activeStore.id} {...tabProps} />
      )}
    </div>
  );
}
