import { useEffect, useState } from "react";
import type { Task } from "./types";

export const releaseReasons = [
  "门店出餐排队久",
  "临时有事无法取餐",
  "距离过远误接单",
];
export const issueReasons = [
  "联系不上收件人",
  "收货地址不清晰",
  "约定放门口/代收点",
  "包装轻微洒漏",
];
export const eventLabels: Record<string, string> = {
  DISPATCH: "门店出餐",
  CLAIM: "骑手接单",
  RELEASE: "释放任务",
  PICKUP: "骑手取餐",
  ISSUE: "上报异常",
  RESOLVE: "商家恢复配送",
  DELIVER: "送达签收",
};
const localTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const currency = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
});
export const feeLabel = (fen: number) => currency.format(fen / 100);
export const handoffCode = (task: Task) =>
  task.shortId ?? task.id.slice(0, 8).toUpperCase();
export function quantityLabel(task: Task) {
  return (task.totalQuantity ?? 0) > task.itemKinds
    ? task.itemKinds + " 种 · 共 " + task.totalQuantity + " 件"
    : task.itemKinds + " 种餐品";
}
export function eventTime(value?: string | null) {
  if (!value) return "—";
  const time = Date.parse(value);
  return Number.isFinite(time) ? localTime.format(time) : "—";
}
export function useNow(interval: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), interval);
    return () => window.clearInterval(tick);
  }, [interval]);
  return now;
}
export function urgency(createdAt: string, now: number) {
  const minutes = Math.max(
    0,
    Math.floor((now - Date.parse(createdAt)) / 60000),
  );
  if (minutes >= 15)
    return { level: "high", text: "超时等待 " + minutes + " 分钟" };
  if (minutes >= 5) return { level: "warn", text: "已等 " + minutes + " 分钟" };
  return { level: "normal", text: "刚出餐 · " + minutes + " 分钟" };
}
export async function copyRiderText(
  value: string,
  label: string,
  notify: (message: string) => void,
) {
  try {
    await navigator.clipboard.writeText(value);
    notify(label + "已复制");
  } catch {
    notify("请长按或选中" + label + "手动复制");
  }
}
