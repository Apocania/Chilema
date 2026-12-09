import { useRef, useState } from "react";
import {
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import {
  AlertCircle,
  Bike,
  Info,
  History,
  ListFilter,
  Radio,
  RotateCw,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";
import {
  api,
  pendingRiderAction,
  submitRiderAction,
  type RiderAction,
  type RiderCommand,
} from "@/lib/api";
import { EmptyState } from "@/components/common/EmptyState";
import type { User } from "@/types";
import { RiderDutyBanner } from "./RiderDutyBanner";
import { RiderActiveTask } from "./RiderActiveTask";
import { RiderHistory } from "./RiderHistory";
import { RiderHall } from "./RiderHall";
import { RiderSidebar } from "./RiderSidebar";
import type {
  Task,
  Active,
  RiderProfile,
  RiderTab,
  HistoryRange,
} from "./types";

type Page = { items: Task[]; nextCursor: string | null };
const tabs = [
  { id: "available", label: "接单大厅", Icon: Radio },
  { id: "current", label: "当前配送", Icon: Bike },
  { id: "history", label: "配送记录", Icon: History },
] as const;
const noChecks = new Set<number>();
const message = (e: unknown) =>
  e instanceof Error ? e.message : "操作失败，请重新读取任务";

export default function RiderPanel({
  user,
  profile,
}: {
  user: User;
  profile: UseQueryResult<RiderProfile>;
}) {
  const qc = useQueryClient();
  const [choice, setChoice] = useState<RiderTab | null>(null);
  const [range, setRange] = useState<HistoryRange>("all");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [checklist, setChecklist] = useState({ assignment: "", ids: noChecks });
  const key = ["rider", user.id];
  const current = useQuery({
    queryKey: [...key, "current"],
    queryFn: ({ signal }) =>
      api<{ task: Active | null }>("/rider/tasks/current", { signal }),
    refetchInterval: 3000,
    refetchOnWindowFocus: "always",
  });
  const task = current.data?.task;
  const assignment = task ? task.id + "/" + task.claimedAt : "";
  const checked =
    checklist.assignment === assignment ? checklist.ids : noChecks;
  const tab = choice ?? (task ? "current" : "available");
  const cursor = cursors[cursors.length - 1];
  const listType = tab === "history" ? "history" : "available";
  const list = useQuery({
    queryKey: [
      ...key,
      "list",
      listType,
      listType === "history" ? range : null,
      cursor,
    ],
    enabled: tab !== "current",
    queryFn: ({ signal }) => {
      const params = new URLSearchParams();
      if (listType === "history") params.set("range", range);
      if (cursor) params.set("cursor", cursor);
      return api<Page>(
        "/rider/tasks/" + listType + (params.size ? "?" + params : ""),
        { signal },
      );
    },
    refetchInterval: tab === "available" ? 5000 : false,
    refetchOnWindowFocus: "always",
  });
  const pending = pendingRiderAction(user.id);
  const locked = busy || !!pending;
  const queryError =
    profile.error ?? current.error ?? (tab === "current" ? null : list.error);
  const refreshing =
    profile.isFetching ||
    current.isFetching ||
    (tab !== "current" && list.isFetching);
  function refresh() {
    return qc.invalidateQueries({ queryKey: key });
  }
  function notify(text: string, error = false) {
    setNotice({ text, error });
    if (error) toast.error(text, { id: "rider-notice" });
    else toast(text, { id: "rider-notice" });
  }
  function changeTab(next: RiderTab) {
    setChoice(next);
    setCursors([null]);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  async function run(fn: () => Promise<void>) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await fn();
    } catch (error) {
      notify(message(error), true);
    } finally {
      try {
        await refresh();
      } finally {
        submitting.current = false;
        setBusy(false);
      }
    }
  }
  async function perform(command: RiderCommand, recover = false) {
    await submitRiderAction(command, recover);
    if (
      command.action === "claim" ||
      command.action === "release" ||
      command.action === "deliver"
    )
      setChecklist({ assignment: "", ids: noChecks });
    changeTab(
      command.action === "deliver"
        ? "history"
        : command.action === "release"
          ? "available"
          : "current",
    );
    notify("交接记录已更新");
  }
  function act(t: Task, action: RiderAction, note?: string) {
    void run(() =>
      perform({
        userId: user.id,
        taskId: t.id,
        version: t.version,
        action,
        note,
        key: crypto.randomUUID(),
      }),
    );
  }
  function toggleDuty() {
    if (!profile.data || locked) return;
    const acceptingTasks = !profile.data.acceptingTasks;
    void run(async () => {
      const updated = await api<RiderProfile>("/rider/me/availability", {
        method: "PATCH",
        body: JSON.stringify({ acceptingTasks }),
      });
      qc.setQueryData([...key, "profile"], updated);
      notify(acceptingTasks ? "已开始接单" : "已暂停接新单");
    });
  }
  return (
    <section className="rider-workspace">
      <RiderDutyBanner
        profile={profile.data}
        locked={locked}
        refreshing={refreshing}
        onToggle={toggleDuty}
        refresh={() => void refresh()}
      />
      {pending && (
        <div className="rider-callout pending" role="status">
          <ShieldAlert size={20} />
          <span>上一次交接的结果待确认。</span>
          <button
            className="rider-btn rider-secondary"
            disabled={busy}
            onClick={() => void run(() => perform(pending, true))}
          >
            核实交接结果
          </button>
        </div>
      )}
      {queryError && (
        <div role="alert" className="rider-callout danger">
          <AlertCircle size={19} />
          <span>{message(queryError)}</span>
          <button className="rider-text-btn" onClick={() => void refresh()}>
            <RotateCw size={15} />
            重新读取
          </button>
        </div>
      )}
      {notice && (
        <p
          role="status"
          className={notice.error ? "rider-callout danger" : "rider-notice"}
        >
          {notice.error ? <AlertCircle size={15} /> : <Info size={15} />}
          {notice.text}
        </p>
      )}
      <div className="rider-board">
        <div className="rider-work-column">
          <nav className="rider-tabs" aria-label="配送任务">
            {tabs.map(({ id, label, Icon }) => (
              <button
                type="button"
                key={id}
                aria-label={label}
                aria-pressed={tab === id}
                onClick={() => changeTab(id)}
              >
                <span className="rider-tab-icon">
                  <Icon size={18} />
                  {id === "available" && !!profile.data?.openHallCount && (
                    <i>
                      {profile.data.openHallCount > 99
                        ? "99+"
                        : profile.data.openHallCount}
                    </i>
                  )}
                  {id === "current" && !!task && (
                    <i className="rider-active-dot" />
                  )}
                </span>
                {label}
              </button>
            ))}
          </nav>
          {tab === "current" &&
            (task ? (
              <RiderActiveTask
                key={assignment}
                task={task}
                checked={checked}
                updateChecked={(ids) => setChecklist({ assignment, ids })}
                notify={notify}
                locked={locked}
                act={act}
              />
            ) : current.isPending ? (
              <div
                className="skeleton rider-loading"
                aria-label="正在读取当前任务"
              />
            ) : (
              !current.error && (
                <EmptyState>
                  当前没有配送任务
                  <button
                    className="rider-btn rider-secondary"
                    onClick={() => changeTab("available")}
                  >
                    查看接单大厅
                  </button>
                </EmptyState>
              )
            ))}
          {tab === "available" && (!list.isError || list.data) && (
            <RiderHall
              tasks={list.data?.items ?? []}
              accepting={profile.data?.acceptingTasks}
              hasTask={!!task}
              disabled={
                locked ||
                !!task ||
                !current.data ||
                !profile.data?.acceptingTasks
              }
              loading={list.isPending}
              onClaim={(t) => act(t, "claim")}
              openCurrent={() => changeTab("current")}
              refresh={() => void refresh()}
            />
          )}
          {tab === "history" && (
            <section className="rider-task-list" aria-label="历史配送记录">
              <div className="rider-section-heading">
                <h2>配送记录</h2>
                <History size={18} />
              </div>
              <div className="rider-history-filters">
                <ListFilter size={16} />
                <div aria-label="配送记录筛选">
                  {(["all", "today"] as const).map((value) => (
                    <button
                      key={value}
                      aria-pressed={range === value}
                      onClick={() => {
                        setRange(value);
                        setCursors([null]);
                      }}
                    >
                      {value === "all" ? "全部记录" : "今日送达"}
                    </button>
                  ))}
                </div>
                <small>
                  {range === "today" ? "今日累计送达 " : "累计送达 "}
                  {(range === "today"
                    ? profile.data?.todayDeliveredCount
                    : profile.data?.totalDeliveredCount) ?? "—"}{" "}
                  单
                </small>
              </div>
              {list.isPending ? (
                <div
                  className="skeleton rider-loading"
                  aria-label="正在读取配送记录"
                />
              ) : (
                !list.isError &&
                !list.data?.items.length && (
                  <EmptyState>
                    {range === "today"
                      ? "今天还没有已送达记录"
                      : "暂无已送达记录"}
                  </EmptyState>
                )
              )}
              {list.data?.items.map((t) => (
                <RiderHistory
                  key={range + "/" + t.id}
                  task={t}
                  notify={notify}
                />
              ))}
            </section>
          )}
          {tab !== "current" &&
            (cursors.length > 1 || list.data?.nextCursor) && (
              <nav className="rider-pagination" aria-label="任务分页">
                {cursors.length > 1 && (
                  <button
                    className="rider-btn rider-secondary"
                    onClick={() => setCursors((c) => c.slice(0, -1))}
                  >
                    上一页
                  </button>
                )}
                {list.data?.nextCursor && (
                  <button
                    className="rider-btn rider-secondary"
                    onClick={() =>
                      setCursors((c) => [...c, list.data!.nextCursor])
                    }
                  >
                    下一页
                  </button>
                )}
              </nav>
            )}
        </div>
        <RiderSidebar
          tab={tab}
          task={task}
          profile={profile.data}
          checked={checked.size}
          openCurrent={() => changeTab("current")}
          refresh={() => void refresh()}
        />
      </div>
    </section>
  );
}
