import { timestamp } from "@/lib/api";
import type { Task } from "./types";
export function RiderHistory({ task }: { task: Task }) {
  return (
    <article className="rider-card delivered">
      <small>{task.deliveredAt && timestamp(task.deliveredAt)} · 已送达</small>
      <h2>{task.storeName}</h2>
      <p>
        {task.pickupPoint} · {task.itemKinds} 种餐品
      </p>
    </article>
  );
}
