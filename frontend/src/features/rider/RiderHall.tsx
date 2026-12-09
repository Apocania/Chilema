import {
  ArrowRight,
  Clock3,
  Hash,
  MapPin,
  Package,
  RefreshCw,
} from "lucide-react";
import { FoodImage } from "@/components/common/FoodImage";
import { EmptyState } from "@/components/common/EmptyState";
import {
  feeLabel,
  handoffCode,
  quantityLabel,
  urgency,
  useNow,
} from "./constants";
import type { Task } from "./types";

type Props = {
  tasks: Task[];
  accepting?: boolean;
  hasTask: boolean;
  disabled: boolean;
  loading: boolean;
  onClaim: (t: Task) => void;
  openCurrent: () => void;
  refresh: () => void;
};

export function RiderHall({
  tasks,
  accepting,
  hasTask,
  disabled,
  loading,
  onClaim,
  openCurrent,
  refresh,
}: Props) {
  const now = useNow(30000);
  return (
    <section className="rider-task-list" aria-label="待领任务">
      <div className="rider-section-heading">
        <h2>接单大厅</h2>
        <button className="rider-text-btn" onClick={refresh}>
          <RefreshCw size={15} />
          刷新大厅
        </button>
      </div>
      {hasTask ? (
        <div className="rider-callout">
          <span>你当前正在配送 1 笔任务，完成本单后可继续接单。</span>
          <button className="rider-text-btn" onClick={openCurrent}>
            查看当前配送 <ArrowRight size={15} />
          </button>
        </div>
      ) : (
        accepting === false && (
          <div className="rider-callout warning">
            你当前处于休息状态，点击上方「开始接单」后即可抢单。
          </div>
        )
      )}
      {loading ? (
        <div className="skeleton rider-loading" aria-label="正在读取任务" />
      ) : (
        tasks.length === 0 && (
          <EmptyState>
            暂无已出餐的待领任务
            <button className="rider-btn rider-secondary" onClick={refresh}>
              立即刷新大厅
            </button>
          </EmptyState>
        )
      )}
      {tasks.map((task) => {
        const wait = urgency(task.createdAt, now);
        return (
          <article className="rider-card hall-card" key={task.id}>
            <div className="rider-hall-top">
              <span className={"rider-badge urgency-" + wait.level}>
                <i />
                {wait.text}
              </span>
              <div className="rider-hall-fee">
                {(task.deliveryFee ?? 0) > 0 && (
                  <span>
                    配送费参考 <b>{feeLabel(task.deliveryFee!)}</b>
                  </span>
                )}
                {!!task.etaMinutes && (
                  <small>
                    <Clock3 size={13} />约 {task.etaMinutes} 分钟
                  </small>
                )}
              </div>
            </div>
            <div className="rider-store-row">
              <FoodImage
                className="rider-store-image"
                image={task.storeImage}
                name={task.storeName}
              />
              <div>
                <h2>
                  <span className="rider-point-tag">取</span>
                  {task.storeName}
                </h2>
                <p>
                  <MapPin size={15} />
                  {task.pickupPoint}
                </p>
              </div>
            </div>
            <div className="rider-hall-meta">
              <span>
                <Package size={15} />
                {quantityLabel(task)}
              </span>
              <span className="rider-code-meta">
                <Hash size={14} />
                {handoffCode(task)}
              </span>
            </div>
            <button
              className="rider-btn rider-primary full"
              disabled={disabled}
              onClick={() => onClaim(task)}
            >
              接这单 <ArrowRight size={17} />
            </button>
          </article>
        );
      })}
    </section>
  );
}
