import {
  ArrowRight,
  ClipboardCheck,
  Radio,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type { Active, RiderProfile, RiderTab } from "./types";
import { handoffCode } from "./constants";

type Props = {
  profile?: RiderProfile;
  task?: Active | null;
  tab: RiderTab;
  checked: number;
  openCurrent: () => void;
  refresh: () => void;
};
export function RiderSidebar({
  profile,
  task,
  tab,
  checked,
  openCurrent,
  refresh,
}: Props) {
  return (
    <aside className="rider-sidebar" aria-label="配送辅助信息">
      {task && tab !== "current" ? (
        <section className="rider-side-card">
          <h2>
            <Radio size={18} />
            进行中任务
          </h2>
          <strong>{task.storeName}</strong>
          <p>
            {task.status === "ASSIGNED" ? "待到店取餐" : "正在配送"} · #
            {handoffCode(task)}
          </p>
          <button className="rider-btn rider-secondary" onClick={openCurrent}>
            前往作业台 <ArrowRight size={15} />
          </button>
        </section>
      ) : task ? (
        <section className="rider-side-card">
          <h2>
            <ClipboardCheck size={18} />
            交接核对
          </h2>
          <div className="rider-side-count">
            <strong>
              {checked}
              <small> / {task.items.length}</small>
            </strong>
            <span>已核对餐品</span>
          </div>
          <ol className="rider-guide">
            <li>到店出示交接编号，按清单核对规格与备注。</li>
            <li>确认取餐后按收货地址配送，交付后确认送达。</li>
          </ol>
        </section>
      ) : (
        <section className="rider-side-card">
          <h2>
            <Radio size={18} />
            大厅概况
          </h2>
          <div className="rider-side-count">
            <strong>{profile?.openHallCount ?? "—"}</strong>
            <span>待领任务</span>
          </div>
          <p>
            {profile?.acceptingTasks
              ? "已开工，大厅自动同步新单。"
              : "开启接单后可领取已出餐的任务。"}
          </p>
          <button className="rider-text-btn" onClick={refresh}>
            <RefreshCw size={14} />
            同步大厅
          </button>
        </section>
      )}
      <section className="rider-side-card rider-recovery-guide">
        <h2>
          <ShieldCheck size={18} />
          交接结果核实
        </h2>
        <p>网络中断后，点击「核实交接结果」可找回上一次操作的回执。</p>
      </section>
    </aside>
  );
}
