import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, MapPin, PackageCheck } from "lucide-react";
import {
  api,
  pendingRiderAction,
  submitRiderAction,
  timestamp,
  type RiderAction,
  type RiderCommand,
} from "./api";
import { authenticationResult } from "./AuthDialog";
import type { Address, User } from "./types";
import "./rider.css";

type Task = {
  id: string;
  version: number;
  status: string;
  storeName: string;
  pickupPoint: string;
  itemKinds: number;
  createdAt: string;
  pickedUpAt: string | null;
  deliveredAt: string | null;
};
type Active = Task & {
  address: Address;
  issue: string | null;
  resolution: string | null;
  items: {
    skuId: number;
    name: string;
    skuName: string;
    quantity: number;
    note: string;
  }[];
};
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
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (user.canDeliver) return <Workspace user={user} />;
  return (
    <section className="rider-workspace">
      <h1>
        <Bike aria-hidden="true" />
        开通骑手
      </h1>
      <form
        className="rider-card"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            const updated = await authenticationResult(
              "/me/rider-onboarding",
              { currentPassword: password },
              user.username,
            );
            onComplete(updated, "已开通骑手工作台");
          } catch (e) {
            setError(message(e));
          } finally {
            setBusy(false);
            setPassword("");
          }
        }}
      >
        <p>使用当前账号领取门店配送任务。开通后可随时开始或暂停接单。</p>
        <label>
          当前密码
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          确认开通骑手
        </button>
      </form>
    </section>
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
      <header className="rider-heading">
        <h1>
          <Bike aria-hidden="true" />
          骑手工作台
        </h1>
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
          <article className="rider-card" key={task.id}>
            <h2>
              {task.status === "ASSIGNED" ? "前往门店取餐" : "送往收货地点"}
            </h2>
            <p>
              <strong>{task.storeName}</strong> · {task.pickupPoint}
            </p>
            <details>
              <summary>交接编号 · {task.id.slice(0, 8)}</summary>
              <code>{task.id}</code>
            </details>
            <ul>
              {task.items.map((i) => (
                <li key={i.skuId}>
                  {i.name} · {i.skuName} × {i.quantity}
                  {i.note && <small>备注 · {i.note}</small>}
                </li>
              ))}
            </ul>
            <p>
              <MapPin size={16} /> {task.address.recipient} ·{" "}
              {task.address.detail}
            </p>
            {task.issue && <p role="status">等待商家处理 · {task.issue}</p>}
            {task.resolution && (
              <p role="status">商家处理结果 · {task.resolution}</p>
            )}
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
                    onClick={() => act(task, "pickup")}
                  >
                    确认取餐
                  </button>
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
          {list.data?.items.map((t) => (
            <article className="rider-card" key={t.id}>
              <h2>
                <PackageCheck size={18} />
                {t.storeName}
              </h2>
              <p>
                {t.pickupPoint} · {t.itemKinds} 种餐品
              </p>
              <small>
                {t.deliveredAt
                  ? "送达 " + timestamp(t.deliveredAt)
                  : "出餐 " + timestamp(t.createdAt)}
              </small>
              {tab === "available" && (
                <button
                  className="primary"
                  disabled={
                    locked ||
                    !!task ||
                    !current.data ||
                    !profile.data?.acceptingTasks
                  }
                  onClick={() => act(t, "claim")}
                >
                  接这单
                </button>
              )}
            </article>
          ))}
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
