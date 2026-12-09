import type { Task } from "./types";
export function RiderHall({
  task,
  disabled,
  claim,
}: {
  task: Task;
  disabled: boolean;
  claim: () => void;
}) {
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - Date.parse(task.createdAt)) / 60000),
  );
  return (
    <article className="rider-card">
      <small>已出餐 {minutes} 分钟</small>
      <h2>{task.storeName}</h2>
      <p>
        {task.pickupPoint} · {task.itemKinds} 种餐品
      </p>
      <button className="primary full" disabled={disabled} onClick={claim}>
        接这单
      </button>
    </article>
  );
}
