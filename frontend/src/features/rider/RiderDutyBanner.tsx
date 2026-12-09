import {
  Bike,
  Flag,
  PackageCheck,
  Power,
  Radio,
  RefreshCw,
  Timer,
} from "lucide-react";
import type { RiderProfile } from "./types";

type Props = {
  profile?: RiderProfile;
  locked: boolean;
  refreshing: boolean;
  onToggle: () => void;
  refresh: () => void;
};

export function RiderDutyBanner({
  profile,
  locked,
  refreshing,
  onToggle,
  refresh,
}: Props) {
  const online = !!profile?.acceptingTasks;
  const openCount = profile?.openHallCount ?? 0;

  return (
    <section
      className="flagship-bento rider-bento"
      aria-label="开工状态与配送战绩"
    >
      <div className={`rider-hero-banner ${online ? "on-duty" : ""}`}>
        <svg
          className="rider-hero-grid"
          viewBox="0 0 640 220"
          aria-hidden="true"
        >
          <defs>
            <pattern
              id="riderCityGrid"
              width="48"
              height="40"
              patternTransform="rotate(-14)"
              patternUnits="userSpaceOnUse"
            >
              <rect
                width="42"
                height="32"
                rx="6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width="640" height="220" fill="url(#riderCityGrid)" />
          <path
            d="M360 190 Q430 140 475 110 T610 42"
            fill="none"
            stroke={online ? "#34d399" : "#ff8a50"}
            strokeWidth="3"
            strokeDasharray="6 6"
            opacity="0.55"
          />
          <circle
            cx="525"
            cy="88"
            r="34"
            fill={online ? "#10b981" : "#ff5a1f"}
            opacity="0.14"
            className="pulse-point"
          />
          <circle
            cx="525"
            cy="88"
            r="8"
            fill={online ? "#34d399" : "#ff7a45"}
          />
        </svg>

        <div className="rider-hero-content">
          <div className="rider-hero-badges">
            <span className={`rider-duty-pill ${online ? "online" : ""}`}>
              <i />
              {!profile
                ? "正在读取开工状态"
                : online
                  ? "接单中 · 实时同步新单"
                  : "当前休息中 · 不会自动接单"}
            </span>
            <span className="rider-hall-pill">
              <Radio size={13} />
              大厅待领 {openCount} 单
            </span>
          </div>

          <h1>
            <Bike aria-hidden="true" />
            骑手配送大厅
          </h1>
          <p className="rider-hero-sub">
            {online
              ? "已上线监听周边门店出餐，抢单后按取餐牌核对餐品即可出发。"
              : "点击下方「开始接单」上线，实时查看并领取周边已出餐任务。"}
          </p>

          <div className="rider-duty-actions">
            <button
              type="button"
              className={
                "rider-btn " +
                (online ? "rider-on-duty-button" : "rider-primary")
              }
              disabled={locked || !profile}
              onClick={onToggle}
            >
              <Power size={16} />
              {online ? "暂停接新单" : "开始接单"}
            </button>
            <button
              type="button"
              className="rider-icon-btn"
              title="刷新工作台"
              aria-label="刷新工作台"
              onClick={refresh}
              disabled={refreshing}
            >
              <RefreshCw size={17} />
            </button>
          </div>
        </div>
      </div>

      <div className="rider-achievement-card">
        <div className="rider-ach-head">
          <span>
            <Flag size={15} />
            今日跑单战绩
          </span>
          <small>{online ? "状态火热" : "待命休息"}</small>
        </div>
        <div className="rider-ach-main">
          <strong>{profile?.todayDeliveredCount ?? "—"}</strong>
          <span>今日已送达（单）</span>
        </div>
        <div className="rider-ach-grid">
          <div className="rider-ach-cell">
            <span>
              <PackageCheck size={14} /> 累计完成
            </span>
            <b>
              {profile?.totalDeliveredCount ?? "—"}
              {profile?.totalDeliveredCount != null && <small> 单</small>}
            </b>
          </div>
          <div className="rider-ach-cell">
            <span>
              <Timer size={14} /> 平均履约
            </span>
            <b>
              {profile?.avgDeliveryMinutes || "—"}
              {!!profile?.avgDeliveryMinutes && <small> 分钟</small>}
            </b>
          </div>
        </div>
      </div>
    </section>
  );
}
