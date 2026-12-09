import { useState } from "react";
import { ChevronDown, CircleCheck, Copy } from "lucide-react";
import { FoodImage } from "@/components/common/FoodImage";
import {
  copyRiderText,
  eventTime,
  feeLabel,
  handoffCode,
  quantityLabel,
} from "./constants";
import type { Task } from "./types";

function intervalLabel(start?: string | null, end?: string | null) {
  if (!start || !end) return null;
  const seconds = Math.max(
    0,
    Math.floor((Date.parse(end) - Date.parse(start)) / 1000),
  );
  return seconds < 60 ? seconds + " 秒" : Math.floor(seconds / 60) + " 分钟";
}
export function RiderHistory({
  task,
  notify,
}: {
  task: Task;
  notify: (message: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const nodes = [
    ["门店出餐", task.createdAt],
    ["骑手接单", task.claimedAt],
    ["确认取餐", task.pickedUpAt],
    ["送达签收", task.deliveredAt],
  ] as const;
  const detailsId = "history-" + task.id;
  return (
    <article className="rider-card delivered history-card">
      <header className="rider-history-summary">
        <FoodImage
          className="rider-history-image"
          image={task.storeImage}
          name={task.storeName}
        />
        <div className="rider-history-title">
          <h2>{task.storeName}</h2>
          <p>
            {task.pickupPoint} · {quantityLabel(task)}
          </p>
          <small>
            <time dateTime={task.deliveredAt ?? undefined}>
              {eventTime(task.deliveredAt)}
            </time>{" "}
            送达
          </small>
        </div>
        <div className="rider-history-status">
          <span className="rider-badge success">
            <CircleCheck size={13} />
            已送达
          </span>
          {task.durationMinutes != null && (
            <small>用时 {task.durationMinutes} 分钟</small>
          )}
        </div>
        <button
          type="button"
          className="rider-history-toggle"
          aria-label={expanded ? "收起详情" : "查看详情"}
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronDown size={18} />
        </button>
      </header>
      <div id={detailsId} className="rider-history-details" hidden={!expanded}>
        <ol className="rider-timeline">
          {nodes.map(([label, at], index) => (
            <li key={label}>
              <i />
              <div>
                <b>{label}</b>
                <time dateTime={at ?? undefined}>{eventTime(at)}</time>
              </div>
              {index > 0 && (
                <small>{intervalLabel(nodes[index - 1][1], at)}</small>
              )}
            </li>
          ))}
        </ol>
        <div className="rider-history-facts">
          <span>
            交接编号 <b>#{handoffCode(task)}</b>
          </span>
          <button
            className="rider-text-btn"
            onClick={() => void copyRiderText(task.id, "交接编号", notify)}
          >
            <Copy size={14} />
            复制完整编号
          </button>
          <code>{task.id}</code>
          <span>
            订单配送费参考 <b>{feeLabel(task.deliveryFee ?? 0)}</b>
          </span>
          <span>
            餐品件数 <b>{task.totalQuantity ?? task.itemKinds} 件</b>
          </span>
        </div>
      </div>
    </article>
  );
}
