import { useState } from "react";
import {
  ArrowRight,
  BadgeCheck,
  Check,
  CheckCheck,
  CircleAlert,
  Copy,
  MapPin,
  PackageCheck,
  Store,
  Ticket,
  TriangleAlert,
} from "lucide-react";
import { FoodImage } from "@/components/common/FoodImage";
import type { RiderAction } from "@/lib/api";
import {
  copyRiderText,
  eventLabels,
  eventTime,
  handoffCode,
  issueReasons,
  releaseReasons,
} from "./constants";
import { RiderRouteCard } from "./RiderRouteCard";
import type { Active, Task } from "./types";

type Props = {
  task: Active;
  checked: Set<number>;
  updateChecked: (ids: Set<number>) => void;
  notify: (message: string) => void;
  locked: boolean;
  act: (task: Task, action: RiderAction, note?: string) => void;
};
type ActionProps = Pick<Props, "task" | "locked" | "act">;

function HandoffControls({
  task,
  locked,
  act,
  count,
}: ActionProps & { count: number }) {
  const [confirming, setConfirming] = useState(false);
  const pickup = task.status === "ASSIGNED";
  const disabled = locked || !!task.issue;
  return (
    <div
      className={"rider-handoff-controls" + (confirming ? " confirming" : "")}
      aria-label="交接操作"
    >
      {confirming ? (
        <>
          <p>
            {pickup
              ? "已核对 " +
                count +
                "/" +
                task.items.length +
                " 项餐品与交接编号？"
              : "确认已交付至 " + task.address.detail + "？"}
          </p>
          <div className="rider-confirm-buttons">
            <button
              className="rider-btn rider-secondary"
              onClick={() => setConfirming(false)}
            >
              返回
            </button>
            <button
              className={
                "rider-btn " + (pickup ? "rider-primary" : "rider-deliver")
              }
              disabled={disabled}
              onClick={() => {
                setConfirming(false);
                act(task, pickup ? "pickup" : "deliver");
              }}
            >
              <CheckCheck size={18} />
              {pickup ? "确认已取餐" : "确认已交付"}
            </button>
          </div>
        </>
      ) : (
        <button
          className={
            "rider-btn full " + (pickup ? "rider-primary" : "rider-deliver")
          }
          disabled={disabled}
          onClick={() => setConfirming(true)}
        >
          {pickup ? <PackageCheck size={18} /> : <BadgeCheck size={18} />}{" "}
          {pickup ? "确认取餐" : "确认送达"}
          <ArrowRight size={17} />
        </button>
      )}
    </div>
  );
}

function ReasonForm({ task, locked, act }: ActionProps) {
  const [note, setNote] = useState("");
  const pickup = task.status === "ASSIGNED";
  const disabled = locked || !!task.issue;
  return (
    <section className="rider-reason-form">
      <h3>
        <CircleAlert size={18} />
        {pickup ? "遇到情况？释放任务" : "配送遇到问题？上报给门店"}
      </h3>
      <div className="rider-reasons" aria-label="快捷原因">
        {(pickup ? releaseReasons : issueReasons).map((reason) => (
          <button
            type="button"
            className="rider-reason-chip"
            key={reason}
            aria-pressed={reason === note}
            disabled={disabled}
            onClick={() => setNote(reason)}
          >
            {reason}
          </button>
        ))}
      </div>
      <div className="rider-reason-input">
        <label>
          {pickup ? "释放原因" : "配送问题"}
          <input
            value={note}
            maxLength={200}
            disabled={disabled}
            onChange={(event) => setNote(event.target.value)}
            placeholder="选择上方原因或填写实际情况"
          />
        </label>
        <button
          className="rider-btn rider-secondary"
          disabled={disabled || !note.trim()}
          onClick={() => act(task, pickup ? "release" : "issues", note.trim())}
        >
          {pickup ? "释放任务" : "上报异常"}
        </button>
      </div>
    </section>
  );
}

export function RiderActiveTask({
  task,
  checked,
  updateChecked,
  notify,
  locked,
  act,
}: Props) {
  const pickup = task.status === "ASSIGNED";
  const count = task.items.filter((item) => checked.has(item.skuId)).length;
  function toggle(skuId: number) {
    const next = new Set(checked);
    if (next.has(skuId)) next.delete(skuId);
    else next.add(skuId);
    updateChecked(next);
  }
  return (
    <article className="rider-card active-task-card">
      <header className="rider-active-head">
        <h2>{pickup ? "前往门店取餐" : "送往收货地点"}</h2>
        <ol className="rider-leg-steps" aria-label="配送阶段">
          <li
            aria-current={pickup ? "step" : undefined}
            className={pickup ? "current" : "done"}
          >
            <i>{pickup ? "1" : <Check size={12} />}</i>到店取餐
          </li>
          <li
            aria-current={pickup ? undefined : "step"}
            className={pickup ? "" : "current"}
          >
            <i>2</i>送往收货点
          </li>
        </ol>
      </header>
      <div className="rider-mission-grid">
        <RiderRouteCard task={task} />
        <section className="rider-handoff-ticket" aria-label="电子取餐牌">
          <div className="rider-ticket-label">
            <Ticket size={17} />
            交接编号
          </div>
          <strong className="rider-short-id">#{handoffCode(task)}</strong>
          <code className="rider-full-id">{task.id}</code>
          <button
            className="rider-text-btn"
            onClick={() => void copyRiderText(task.id, "交接编号", notify)}
          >
            <Copy size={14} />
            复制完整编号
          </button>
          <div className="rider-ticket-store">
            <FoodImage
              className="rider-ticket-image"
              name={task.storeName}
              image={task.storeImage}
            />
            <div>
              <strong>{task.storeName}</strong>
              <small>{task.pickupPoint}</small>
            </div>
          </div>
        </section>
      </div>
      <section className="rider-checklist">
        <div className="rider-section-heading">
          <h3>
            餐品核对{" "}
            <small>
              已核对 {count} / {task.items.length} 项
            </small>
          </h3>
          <button
            className="rider-text-btn"
            disabled={count === task.items.length}
            onClick={() =>
              updateChecked(new Set(task.items.map((item) => item.skuId)))
            }
          >
            <CheckCheck size={16} />
            全部核对
          </button>
        </div>
        <progress
          aria-label="餐品核对进度"
          value={count}
          max={Math.max(task.items.length, 1)}
        />
        <ul>
          {task.items.map((item) => (
            <li key={item.skuId} data-checked={checked.has(item.skuId)}>
              <label>
                <input
                  type="checkbox"
                  checked={checked.has(item.skuId)}
                  aria-label={"核对" + item.name}
                  onChange={() => toggle(item.skuId)}
                />
                <FoodImage
                  className="rider-item-image"
                  image={item.image}
                  name={item.name}
                />
                <span className="rider-dish">
                  <b>{item.name}</b>
                  <small>{item.skuName}</small>
                </span>
                <strong>× {item.quantity}</strong>
              </label>
              {item.note && (
                <p className="rider-customer-note">
                  <TriangleAlert size={14} />
                  备注 · {item.note}
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className="rider-address-card">
        <MapPin size={20} />
        <div>
          <h3>
            收件人 · {task.address.recipient}{" "}
            <small>{task.address.label}</small>
          </h3>
          <p>{task.address.detail}</p>
        </div>
        <button
          className="rider-text-btn"
          onClick={() =>
            void copyRiderText(task.address.detail, "地址", notify)
          }
        >
          <Copy size={14} />
          复制地址
        </button>
      </section>
      {task.issue && (
        <p className="rider-callout danger" role="status">
          <TriangleAlert size={18} />
          等待商家处理 · {task.issue}
        </p>
      )}
      {task.resolution && (
        <p className="rider-callout resolved" role="status">
          <BadgeCheck size={18} />
          商家处理结果 · {task.resolution}
        </p>
      )}
      <HandoffControls
        key={"control-" + task.version}
        task={task}
        locked={locked}
        act={act}
        count={count}
      />
      <ReasonForm
        key={"reason-" + task.version}
        task={task}
        locked={locked}
        act={act}
      />
      {!!task.events?.length && (
        <section className="rider-events">
          <h3>
            <Store size={17} />
            本单交接时间轴
          </h3>
          <ol className="rider-timeline">
            {task.events.map((event, index) => (
              <li key={event.at + event.action + index}>
                <i />
                <div>
                  <b>{eventLabels[event.action] ?? event.action}</b>
                  {event.note && <p>{event.note}</p>}
                </div>
                <time dateTime={event.at}>{eventTime(event.at)}</time>
              </li>
            ))}
          </ol>
        </section>
      )}
    </article>
  );
}
