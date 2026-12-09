import { Link } from "react-router";
import {
  AlertTriangle,
  ArrowUpRight,
  Clock,
  Flame,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { FoodImage } from "@/components/common/FoodImage";
import { Switch } from "@/components/ui/Switch";
import { money } from "@/lib/api";
import type { MerchantAnalytics, MerchantStore } from "@/types";

export function MerchantHeroBento({
  activeStore,
  stores,
  analytics,
  busy,
  onSelectStore,
  onToggleOpen,
  onToggleAutoAccept,
  onGoOrders,
}: {
  activeStore: MerchantStore;
  stores: MerchantStore[];
  analytics?: MerchantAnalytics;
  busy: boolean;
  onSelectStore: (id: number) => void;
  onToggleOpen: () => void;
  onToggleAutoAccept: () => void;
  onGoOrders: () => void;
}) {
  const b = analytics?.statusBreakdown;
  const pending = b?.pendingAccept ?? activeStore.stats.pendingAccept;
  const inProgress = b
    ? b.preparing + b.readyForPickup + b.delivering
    : activeStore.stats.inProgress;
  const openIssues = b?.openIssues ?? 0;
  const todayRevenue = b?.todayRevenue ?? activeStore.stats.paidRevenue;
  const todayOrders = b?.todayOrders ?? activeStore.stats.paidOrders;

  return (
    <section className="flagship-bento merchant-bento" aria-label="商家店铺概览">
      <div className="merchant-hero-banner">
        <FoodImage
          image={activeStore.image}
          storeId={activeStore.id}
          name={activeStore.name}
          eager
        />
        <div className="merchant-hero-content">
          <div className="merchant-hero-top">
            <span className="merchant-hero-pill">{activeStore.category}</span>
            {activeStore.discountAmount > 0 && (
              <span className="merchant-hero-pill promo">
                满{activeStore.discountThreshold / 100}减
                {activeStore.discountAmount / 100}
              </span>
            )}
            <span
              className={`merchant-badge ${activeStore.open ? "open" : "closed"}`}
            >
              {activeStore.open ? "营业中" : "已打烊"}
            </span>
            {activeStore.autoAccept && (
              <span className="merchant-hero-pill promo">自动接单中</span>
            )}
            {stores.length > 1 && (
              <select
                className="merchant-hero-select"
                aria-label="切换管理店铺"
                value={activeStore.id}
                onChange={(e) => onSelectStore(Number(e.target.value))}
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    切换：{s.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <h1>{activeStore.name}</h1>
          <p className="merchant-hero-desc">{activeStore.description}</p>
          <div className="merchant-hero-foot">
            <div className="merchant-hero-meta">
              <span>
                <Clock size={13} /> 预计 {activeStore.etaMinutes} 分钟
              </span>
              <span>起送 {money(activeStore.minSpend)}</span>
              <span>配送 {money(activeStore.deliveryFee)}</span>
              <span>包装 {money(activeStore.packagingFee)}/件</span>
            </div>
            <div className="merchant-hero-actions">
              <label className="merchant-hero-switch">
                <Switch
                  checked={activeStore.open}
                  aria-label="营业状态"
                  disabled={busy}
                  onCheckedChange={onToggleOpen}
                />
                <span>{activeStore.open ? "营业中" : "已打烊"}</span>
              </label>
              <label className="merchant-hero-switch">
                <Switch
                  checked={!!activeStore.autoAccept}
                  aria-label="自动接单"
                  disabled={busy}
                  onCheckedChange={onToggleAutoAccept}
                />
                <span>{activeStore.autoAccept ? "自动接单开" : "自动接单关"}</span>
              </label>
              <Link
                to={`/store/${activeStore.id}`}
                className="merchant-preview-link"
              >
                顾客视角预览
                <ArrowUpRight size={14} />
              </Link>
            </div>
          </div>
        </div>
      </div>

      <div className="merchant-pulse-card" aria-label="经营实时计数">
        <div className="merchant-pulse-head">
          <span>
            <Sparkles size={15} />
            今日实时经营
          </span>
          <small>
            <TrendingUp size={13} /> 累计 {money(activeStore.stats.paidRevenue)}
          </small>
        </div>
        <div className="merchant-pulse-revenue">
          <strong>{money(todayRevenue)}</strong>
          <span>今日已支付 {todayOrders} 单</span>
        </div>
        <div className="merchant-pulse-grid">
          <button
            type="button"
            className={`merchant-pulse-cell ${pending > 0 ? "urgent" : ""}`}
            onClick={onGoOrders}
          >
            <span>
              <Flame size={13} /> 待接单
            </span>
            <b>{pending}</b>
          </button>
          <button
            type="button"
            className="merchant-pulse-cell"
            onClick={onGoOrders}
          >
            <span>制作配送</span>
            <b>{inProgress}</b>
          </button>
          <button
            type="button"
            className={`merchant-pulse-cell ${openIssues > 0 ? "danger" : ""}`}
            onClick={onGoOrders}
          >
            <span>
              <AlertTriangle size={13} /> 配送异常
            </span>
            <b>{openIssues}</b>
          </button>
        </div>
      </div>
    </section>
  );
}
