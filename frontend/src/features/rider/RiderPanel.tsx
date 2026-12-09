import { RiderOnboarding } from "./RiderOnboarding";
import type { Task, Active } from "@/features/rider/types";
import { RiderActiveTask } from "@/features/rider/RiderActiveTask";
import { RiderHistory } from "./RiderHistory";
import { RiderHall } from "@/features/rider/RiderHall";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike } from "lucide-react";
import {
  api,
  pendingRiderAction,
  submitRiderAction,
  type RiderAction,
  type RiderCommand,
} from "@/lib/api";

import type { User } from "@/types";
import "@/styles/rider.css";

type Page = { items: Task[]; nextCursor: string | null };
type Tab = "available" | "current" | "history";
const labels: Record<Tab, string> = {
  available: "接单大厅",
  current: "当前配送",
  history: "配送记录",
};
const message = (e: unknown) =>
  e instanceof Error ? e.message : "操作失败，请重新读取任务";

export default function RiderPanel({
  user,
  onComplete,
}: {
  user: User;
  onComplete: (user: User, notice: string) => void;
}) {
  return user.canDeliver ? (
    <Workspace user={user} />
  ) : (
    <RiderOnboarding user={user} onComplete={onComplete} />
  );
}

function Workspace({ user }: { user: User }) {
  const qc = useQueryClient();
  const [choice, setChoice] = useState<Tab | null>(null);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const key = ["rider", user.id];
  const profile = useQuery({
    queryKey: [...key, "profile"],
    queryFn: () => api<{ acceptingTasks: boolean }>("/rider/me"),
    refetchOnWindowFocus: "always",
  });
  const current = useQuery({
    queryKey: [...key, "current"],
    queryFn: () => api<{ task: Active | null }>("/rider/tasks/current"),
    refetchInterval: 3000,
    refetchOnWindowFocus: "always",
  });
  const task = current.data?.task;
  const tab = choice ?? (task ? "current" : "available");
  const cursor = cursors[cursors.length - 1];
  const list = useQuery({
    queryKey: [...key, tab, cursor],
    enabled: tab !== "current",
    queryFn: () =>
      api<Page>(
        `/rider/tasks/${tab}${cursor ? "?cursor=" + encodeURIComponent(cursor) : ""}`,
      ),
    refetchInterval: tab === "available" ? 5000 : false,
    refetchOnWindowFocus: "always",
  });
  const pending = pendingRiderAction(user.id);
  const locked = busy || !!pending;
  const changeTab = (next: Tab) => {
    setChoice(next);
    setCursors([null]);
    setConfirmId(null);
  };
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setNotice(message(e));
    } finally {
      await qc.invalidateQueries({ queryKey: key });
      setBusy(false);
    }
  }
  async function perform(command: RiderCommand, recover = false) {
    await submitRiderAction(command, recover);
    setNote("");
    setConfirmId(null);
    const next =
      command.action === "deliver"
        ? "history"
        : command.action === "release"
          ? "available"
          : "current";
    changeTab(next);
    setNotice("交接记录已更新");
  }
  function act(t: Task, action: RiderAction) {
    void run(() =>
      perform({
        userId: user.id,
        taskId: t.id,
        version: t.version,
        action,
        note:
          action === "issues" || action === "release" ? note.trim() : undefined,
        key: crypto.randomUUID(),
      }),
    );
  }
  const queryError =
    profile.error ?? current.error ?? (tab !== "current" ? list.error : null);
  return (
    <section className="rider-workspace">
      <header
        className={
          "rider-heading " + (profile.data?.acceptingTasks ? "on-duty" : "")
        }
      >
        <div>
          <small>
            {profile.data?.acceptingTasks ? "接单中 · 实时刷新" : "休息中"}
          </small>
          <h1>
            <Bike aria-hidden="true" />
            骑手工作台
          </h1>
        </div>
        <button
          type="button"
          className={profile.data?.acceptingTasks ? "secondary" : "primary"}
          disabled={locked || !profile.data}
          onClick={() =>
            void run(async () => {
              await api("/rider/me/availability", {
                method: "PATCH",
                body: JSON.stringify({
                  acceptingTasks: !profile.data?.acceptingTasks,
                }),
              });
            })
          }
        >
          {profile.data?.acceptingTasks ? "暂停接新单" : "开始接单"}
        </button>
      </header>
      <nav className="rider-tabs" aria-label="配送任务">
        {(Object.keys(labels) as Tab[]).map((t) => (
          <button
            type="button"
            key={t}
            aria-pressed={tab === t}
            onClick={() => changeTab(t)}
          >
            {labels[t]}
          </button>
        ))}
      </nav>
      {notice && <p role="status">{notice}</p>}
      {pending && (
        <div className="rider-card" role="status">
          上一次交接的结果待确认。
          <button
            className="secondary"
            disabled={busy}
            onClick={() => void run(() => perform(pending, true))}
          >
            核实交接结果
          </button>
        </div>
      )}
      {queryError && (
        <p role="alert">
          {message(queryError)}{" "}
          <button onClick={() => void qc.invalidateQueries({ queryKey: key })}>
            重新读取
          </button>
        </p>
      )}
      {tab === "current" ? (
        task ? (
          <RiderActiveTask
            key={task.id}
            {...{
              task,
              note,
              setNote,
              setNotice,
              locked,
              act,
              confirmId,
              setConfirmId,
            }}
          />
        ) : (
          !current.error && (
            <p className="rider-empty">
              {current.isPending ? "正在读取当前任务…" : "当前没有配送任务"}
            </p>
          )
        )
      ) : (
        <>
          {!list.error && !list.data?.items.length && (
            <p className="rider-empty">
              {list.isPending
                ? "正在读取任务…"
                : tab === "available"
                  ? "暂无已出餐的待领任务"
                  : "暂无已送达记录"}
            </p>
          )}
          {list.data?.items.map((t) =>
            tab === "available" ? (
              <RiderHall
                key={t.id}
                task={t}
                disabled={
                  locked ||
                  !!task ||
                  !current.data ||
                  !profile.data?.acceptingTasks
                }
                claim={() => act(t, "claim")}
              />
            ) : (
              <RiderHistory key={t.id} task={t} />
            ),
          )}
          <div className="rider-actions">
            {cursors.length > 1 && (
              <button
                className="secondary"
                onClick={() => setCursors((c) => c.slice(0, -1))}
              >
                上一页
              </button>
            )}
            {list.data?.nextCursor && (
              <button
                className="secondary"
                onClick={() => setCursors((c) => [...c, list.data!.nextCursor])}
              >
                下一页
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
