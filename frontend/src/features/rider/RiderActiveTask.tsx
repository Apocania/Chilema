import { useState } from "react";
import { MapPin } from "lucide-react";
import type { Active, Task } from "./types";
import type { RiderAction } from "@/lib/api";
type Props = {
  task: Active;
  note: string;
  setNote: (s: string) => void;
  setNotice: (s: string) => void;
  locked: boolean;
  act: (t: Task, action: RiderAction) => void;
  confirmId: string | null;
  setConfirmId: (id: string | null) => void;
};
export function RiderActiveTask({
  task,
  note,
  setNote,
  setNotice,
  locked,
  act,
  confirmId,
  setConfirmId,
}: Props) {
  const [pickupConfirm, setPickupConfirm] = useState(false);
  return (
    <article className="rider-card" key={task.id}>
      <small>步骤 {task.status === "ASSIGNED" ? "1/2" : "2/2"}</small>
      <h2>{task.status === "ASSIGNED" ? "前往门店取餐" : "送往收货地点"}</h2>
      <p>
        <strong>{task.storeName}</strong> · {task.pickupPoint}
      </p>
      <details>
        <summary>交接编号 · {task.id.slice(0, 8)}</summary>
        <button
          type="button"
          className="handoff-id"
          onClick={() =>
            void navigator.clipboard
              .writeText(task.id)
              .then(() => setNotice("交接编号已复制"))
              .catch(() => setNotice(task.id))
          }
        >
          {task.id}
        </button>
      </details>
      <ul>
        {task.items.map((i) => (
          <li key={i.skuId}>
            <label>
              <input type="checkbox" aria-label={"核对" + i.name} /> {i.name} ·{" "}
              {i.skuName} × {i.quantity}
            </label>
            {i.note && <small>备注 · {i.note}</small>}
          </li>
        ))}
      </ul>
      <p>
        <MapPin size={16} /> {task.address.recipient} · {task.address.detail}
      </p>
      {task.issue && <p role="status">等待商家处理 · {task.issue}</p>}
      {task.resolution && <p role="status">商家处理结果 · {task.resolution}</p>}
      <label>
        {task.status === "ASSIGNED" ? "释放原因" : "配送问题"}
        <input
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="rider-actions">
        {task.status === "ASSIGNED" ? (
          <>
            <button
              className="primary"
              disabled={locked}
              onClick={() => setPickupConfirm(true)}
            >
              确认取餐
            </button>
            {pickupConfirm && (
              <div className="confirm-handoff">
                已核对餐品和交接编号？{" "}
                <button
                  className="primary"
                  disabled={locked}
                  onClick={() => {
                    setPickupConfirm(false);
                    act(task, "pickup");
                  }}
                >
                  确认已取餐
                </button>
                <button onClick={() => setPickupConfirm(false)}>返回</button>
              </div>
            )}
            <button
              className="secondary"
              disabled={locked || !note.trim()}
              onClick={() => act(task, "release")}
            >
              释放任务
            </button>
          </>
        ) : (
          <>
            {confirmId === task.id ? (
              <>
                <span>已交付至 {task.address.detail}？</span>
                <button
                  className="primary"
                  disabled={locked || !!task.issue}
                  onClick={() => act(task, "deliver")}
                >
                  确认已交付
                </button>
                <button
                  className="secondary"
                  onClick={() => setConfirmId(null)}
                >
                  返回
                </button>
              </>
            ) : (
              <button
                className="primary"
                disabled={locked || !!task.issue}
                onClick={() => setConfirmId(task.id)}
              >
                确认送达
              </button>
            )}
            <button
              className="secondary"
              disabled={locked || !!task.issue || !note.trim()}
              onClick={() => act(task, "issues")}
            >
              上报异常
            </button>
          </>
        )}
      </div>
    </article>
  );
}
