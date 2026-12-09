import {
  Bike,
  Power,
  RefreshCw,
  Timer,
  PackageCheck,
  Flag,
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
  return (
    <section className="rider-dashboard" aria-label="开工状态与配送战绩">
      <div className={"rider-duty " + (online ? "on-duty" : "")}>
        <div className="rider-duty-copy">
          <p className="rider-duty-state">
            <i />
            {!profile
              ? "正在读取开工状态"
              : online
                ? "接单中 · 实时同步新单"
                : "当前休息中 · 不会自动接单"}
          </p>
          <h1>
            <Bike aria-hidden="true" />
            骑手工作台
          </h1>
        </div>
        <div className="rider-duty-actions">
          <button
            className={
              "rider-btn " + (online ? "rider-on-duty-button" : "rider-primary")
            }
            disabled={locked || !profile}
            onClick={onToggle}
          >
            <Power size={16} />
            {online ? "暂停接新单" : "开始接单"}
          </button>
          <button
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
      <div className="rider-kpis">
        {[
          {
            label: "今日送达",
            value: profile?.todayDeliveredCount,
            unit: "单",
            Icon: Flag,
          },
          {
            label: "累计完成",
            value: profile?.totalDeliveredCount,
            unit: "单",
            Icon: PackageCheck,
          },
          {
            label: "平均履约",
            value: profile?.avgDeliveryMinutes || undefined,
            unit: "分钟",
            Icon: Timer,
          },
        ].map(({ label, value, unit, Icon }) => (
          <div className="rider-kpi" key={label}>
            <span>
              <Icon size={16} />
              {label}
            </span>
            <strong>
              {value ?? "—"}
              {value != null && <small>{unit}</small>}
            </strong>
          </div>
        ))}
      </div>
    </section>
  );
}
