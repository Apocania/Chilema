import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  Check,
  Clock,
  LoaderCircle,
  MessageCircle,
  Plus,
  Square,
  Utensils,
} from "lucide-react";
import { api, ApiError, money, timestamp, transaction } from "./api";
import { FoodArt } from "./FoodArt";
import { Fees } from "./CheckoutFees";
import type { Address, Order, Snapshot, User } from "./types";
import { deliveryLabel } from "./delivery";
import "./chat.css";

type AgentEvent = {
  seq: number;
  runId: string;
  type: string;
  data: Record<string, any>;
  at: string;
};
type Conversation = { id: string; title: string; updatedAt: string };
type Card = {
  cardId: string;
  cardRevision: number;
  budget: number | null;
  status: string;
  quoteId: string;
  expiresAt: string;
  snapshot: Snapshot;
  reason: string;
  orderId: string | null;
  order: Order | null;
  actions: string[];
};
type Run = { id: string; state: string; errorMessage?: string };
type PreferenceProposal = {
  id: string;
  key: string;
  value: string;
  scene: string;
  revision: number;
  status: string;
  expiresAt: string;
};
type ConversationView = {
  id: string;
  events: AgentEvent[];
  cards: Card[];
  run: Run | null;
  proposals?: PreferenceProposal[];
};
type PendingMessage = {
  conversationId: string;
  text: string;
  requestKey: string;
  addressId: number | null;
};
const toolNames: Record<string, string> = {
  list_stores: "查看店铺",
  search_menu: "寻找餐品",
  get_store_menu: "比较菜单",
  list_coupons: "查找优惠",
  claim_coupon: "领取免费券",
  set_constraints: "更新预算约束",
  set_meal_constraints: "核对本次口味要求",
  read_relevant_memory: "读取相关偏好与记忆",
  recommend_menu: "比较适合你的候选",
  load_skill: "加载所需比较方法",
  propose_preference: "准备长期偏好提案",
  quote_selection: "核算费用",
  present_order_card: "准备选餐卡片",
  read_order: "核实订单",
};
const fulfillment: Record<string, string> = {
  NOT_STARTED: "等待店铺接单",
  ACCEPTED: "已接单",
  PREPARING: "正在备餐",
  READY_FOR_PICKUP: "已出餐，等待骑手",
  DELIVERING: "配送途中",
  COMPLETED: "已送达",
};

export default function ChatPanel({
  user,
  addresses,
  onOrder,
  onChanged,
}: {
  user: User;
  addresses: Address[];
  onOrder: (id: string) => void;
  onChanged: () => Promise<void>;
}) {
  const qc = useQueryClient();
  const storageKey = `chilema.chat:${user.id}`;
  const pendingKey = `chilema.chat-message:${user.id}`;
  const [conversationId, setConversationId] = useState<string | null>(() =>
    sessionStorage.getItem(storageKey),
  );
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [input, setInput] = useState("");
  const [addressId, setAddressId] = useState(0);
  const [sending, setSending] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [connected, setConnected] = useState(false);
  const [streamText, setStreamText] = useState<{
    runId: string;
    text: string;
  } | null>(null);
  const [staleCards, setStaleCards] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<PendingMessage | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(pendingKey) ?? "null");
    } catch {
      return null;
    }
  });
  const thread = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const conversations = useQuery({
    queryKey: ["agent-conversations", user.id],
    queryFn: () => api<Conversation[]>("/agent/conversations"),
  });
  const view = useQuery({
    queryKey: ["agent-conversation", user.id, conversationId],
    queryFn: () =>
      api<ConversationView>(`/agent/conversations/${conversationId}`),
    enabled: !!conversationId,
    refetchInterval: conversationId ? 5000 : false,
  });
  function merge(incoming: AgentEvent[]) {
    setEvents((previous) =>
      [
        ...new Map([...previous, ...incoming].map((e) => [e.seq, e])).values(),
      ].sort((a, b) => a.seq - b.seq),
    );
  }
  useEffect(() => {
    setEvents([]);
    setStreamText(null);
    setConnected(false);
  }, [conversationId]);
  useEffect(() => {
    if (view.data) merge(view.data.events);
  }, [view.data]);
  useEffect(() => {
    if (!conversationId) return;
    const stream = new EventSource(
      `/api/v1/agent/conversations/${conversationId}/stream`,
    );
    stream.onopen = () => setConnected(true);
    stream.onerror = () => setConnected(false);
    stream.addEventListener("agent", (event) => {
      try {
        const row = JSON.parse((event as MessageEvent).data) as AgentEvent;
        merge([row]);
        if (
          [
            "card.upsert",
            "run.state",
            "profile.changed",
            "preference.proposed",
            "preference.updated",
          ].includes(row.type)
        ) {
          void qc.invalidateQueries({
            queryKey: ["agent-conversation", user.id, conversationId],
          });
          void qc.invalidateQueries({
            queryKey: ["agent-conversations", user.id],
          });
        }
      } catch {
        /* Reconnection and the history query recover complete persisted events. */
      }
    });
    stream.addEventListener("delta", (event) => {
      try {
        setStreamText(JSON.parse((event as MessageEvent).data));
      } catch {}
    });
    return () => stream.close();
  }, [conversationId, user.id, qc]);
  useEffect(() => {
    const element = thread.current;
    element?.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
  }, [events.length, acting, streamText?.text]);
  const cards = useMemo(() => {
    const result = new Map(
      (view.data?.cards ?? []).map((card) => [card.cardId, card]),
    );
    for (const event of events)
      if (event.type === "card.upsert") {
        const card = event.data.card as Card,
          current = result.get(card.cardId);
        if (!current || card.cardRevision > current.cardRevision)
          result.set(card.cardId, card);
      }
    return result;
  }, [view.data?.cards, events]);
  const lastState = [...events]
    .reverse()
    .find(
      (e) =>
        e.type === "run.state" &&
        (!view.data?.run || e.runId === view.data.run.id),
    );
  const runState = lastState?.data.state ?? view.data?.run?.state;
  const running = ["QUEUED", "RUNNING"].includes(runState);
  const progress = [...events]
    .reverse()
    .find((e) => e.type === "tool.completed" && e.runId === lastState?.runId);

  function select(id: string | null) {
    setConversationId(id);
    if (id) sessionStorage.setItem(storageKey, id);
    else sessionStorage.removeItem(storageKey);
    setNotice("");
  }
  async function send(original?: PendingMessage) {
    if (sending || (!original && !input.trim())) return;
    if (pending && !original) {
      setNotice("请先重试上次消息，避免重复启动选餐");
      return;
    }
    const message = original ?? {
      conversationId: conversationId ?? crypto.randomUUID(),
      text: input.trim(),
      requestKey: crypto.randomUUID(),
      addressId: addressId || addresses[0]?.id || null,
    };
    sessionStorage.setItem(pendingKey, JSON.stringify(message));
    setPending(message);
    setSending(true);
    setNotice("");
    try {
      await api("/agent/conversations", {
        method: "POST",
        body: JSON.stringify({ id: message.conversationId }),
      });
      await api(`/agent/conversations/${message.conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({
          text: message.text,
          requestKey: message.requestKey,
          addressId: message.addressId,
        }),
      });
      select(message.conversationId);
      sessionStorage.removeItem(pendingKey);
      setPending(null);
      setInput("");
      await qc.invalidateQueries({
        queryKey: ["agent-conversation", user.id, message.conversationId],
      });
      await qc.invalidateQueries({
        queryKey: ["agent-conversations", user.id],
      });
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "消息暂未发出，请重试",
      );
      if (error instanceof ApiError && !error.uncertain) {
        sessionStorage.removeItem(pendingKey);
        setPending(null);
      }
    } finally {
      setSending(false);
    }
  }
  async function action(card: Card, kind: "pay" | "refresh") {
    if (acting) return;
    setActing(card.cardId);
    setNotice("");
    try {
      if (kind === "pay") {
        await transaction<Order>(
          user.id,
          "AGENT_CHECKOUT",
          `/agent/cards/${card.cardId}/checkout`,
          `${card.cardId}:${card.cardRevision}`,
          { cardRevision: card.cardRevision },
        );
        setNotice("模拟钱包支付成功");
      } else {
        await api(`/agent/cards/${card.cardId}/refresh`, {
          method: "POST",
          body: JSON.stringify({ cardRevision: card.cardRevision }),
        });
        setStaleCards((previous) => {
          const next = new Set(previous);
          next.delete(card.cardId);
          return next;
        });
        setNotice("已重新核价，请核对新金额后确认支付");
      }
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "操作未完成，请核实状态",
      );
      if (
        error instanceof ApiError &&
        [
          "PRICE_CHANGED",
          "QUOTE_EXPIRED",
          "COUPON_INVALID",
          "OUT_OF_STOCK",
          "CARD_CHANGED",
        ].includes(error.code)
      )
        setStaleCards((previous) => new Set([...previous, card.cardId]));
    } finally {
      setActing(null);
      await qc.invalidateQueries({
        queryKey: ["agent-conversation", user.id, conversationId],
      });
      await onChanged();
    }
  }
  const seenCards = new Set<string>();
  const seenProposals = new Set<string>();
  async function refreshPreferenceData() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["profile", user.id] }),
      qc.invalidateQueries({ queryKey: ["memories", user.id] }),
      qc.invalidateQueries({ queryKey: ["recommendations", user.id] }),
    ]);
  }
  async function preferenceAction(
    proposal: PreferenceProposal,
    confirm: boolean,
  ) {
    if (acting) return;
    setActing(proposal.id);
    setNotice("");
    try {
      await api(
        `/me/preference-proposals/${proposal.id}/${confirm ? "confirm" : "dismiss"}`,
        {
          method: "POST",
          headers: confirm
            ? { "Idempotency-Key": `preference_${proposal.id}` }
            : {},
          body: JSON.stringify(confirm ? { revision: proposal.revision } : {}),
        },
      );
      await Promise.all([
        qc.invalidateQueries({
          queryKey: ["agent-conversation", user.id, conversationId],
        }),
        refreshPreferenceData(),
      ]);
      setNotice(
        confirm
          ? "偏好确认已处理，可在“我的偏好”中查看和修改。"
          : "已忽略，未保存为长期偏好。",
      );
    } catch (error) {
      const latest = await view.refetch();
      const status = latest.data?.proposals?.find(
        (p) => p.id === proposal.id,
      )?.status;
      if (status === (confirm ? "CONFIRMED" : "DISMISSED")) {
        await refreshPreferenceData();
        setNotice(
          confirm
            ? "已核实，偏好已保存，可在“我的偏好”中查看和修改。"
            : "已核实，提案已忽略，未保存为长期偏好。",
        );
      } else {
        setNotice(
          error instanceof Error
            ? error.message
            : "确认结果暂未核实，请刷新查看；不会自动再次保存",
        );
      }
    } finally {
      setActing(null);
    }
  }
  function proposalView(proposal: PreferenceProposal) {
    const labels: Record<string, string> = {
      CATEGORY: "餐品类目",
      STORE: "常选店铺",
      SPICE_MAX: "默认辣度上限",
      PRICE_MAX: "常用餐费偏好",
      EXCLUDE_INGREDIENT: "排除食材",
    };
    const periods: Record<string, string> = {
      ALL: "后续所有餐段",
      BREAKFAST: "后续早餐",
      LUNCH: "后续午餐",
      DINNER: "后续晚餐",
      LATE_NIGHT: "后续夜宵",
    };
    let value = proposal.value;
    if (proposal.key === "SPICE_MAX")
      value = ["不辣", "微辣", "中辣", "重辣"][Number(value)] ?? value;
    if (proposal.key === "PRICE_MAX") value = money(Number(value));
    const active =
      proposal.status === "PENDING" &&
      Date.parse(proposal.expiresAt) > Date.now();
    return (
      <article
        className="agent-preference-card"
        key={proposal.id}
        data-testid="preference-proposal"
      >
        <span className="eyebrow">由你决定是否长期保存</span>
        <h3>把这个偏好留给以后的推荐？</h3>
        <p>
          {labels[proposal.key] ?? "餐食偏好"}：<strong>{value}</strong>
        </p>
        <p>{periods[proposal.scene] ?? "后续推荐"}使用；不会因此下单或扣款。</p>
        {active ? (
          <div className="agent-card-actions">
            <button
              className="secondary"
              disabled={!!acting}
              onClick={() => void preferenceAction(proposal, false)}
            >
              仅用于本次 / 忽略
            </button>
            <button
              className="primary"
              disabled={!!acting}
              onClick={() => void preferenceAction(proposal, true)}
            >
              {acting === proposal.id ? "正在核实…" : "保存为长期偏好"}
            </button>
          </div>
        ) : (
          <small>
            {(
              {
                CONFIRMED: "该提案已确认，当前内容可在“我的偏好”中查看。",
                DISMISSED: "已忽略，未保存。",
                STALE: "偏好已变化，此提案不再生效。",
                EXPIRED: "提案已过期，需要时可以重新告诉助手。",
              } as Record<string, string>
            )[proposal.status] ?? "提案已过期，需要重新确认。"}
          </small>
        )}
      </article>
    );
  }
  function cardView(card: Card) {
    const expired =
      card.status === "EXPIRED" ||
      (card.status === "QUOTED" &&
        new Date(card.expiresAt).getTime() <= Date.now());
    const editable =
      card.status === "QUOTED" && !expired && !staleCards.has(card.cardId);
    return (
      <article
        className="agent-order-card"
        key={card.cardId}
        data-testid="agent-order-card"
      >
        <header>
          <span className="agent-store-mark">
            <Utensils size={18} />
          </span>
          <div>
            <h3>{card.snapshot.storeName}</h3>
            {typeof card.budget === "number" && (
              <small>预算上限 {money(card.budget)}</small>
            )}
            <small>
              {card.order?.paymentState === "PAID"
                ? "付款成功"
                : card.status === "SUPERSEDED"
                  ? "已被新方案替代"
                  : expired
                    ? "报价已过期"
                    : "为你准备的选餐方案"}
            </small>
          </div>
          {card.order?.paymentState === "PAID" && <Check size={21} />}
        </header>
        <div className="agent-dishes">
          {card.snapshot.items.map((item) => (
            <div key={item.skuId}>
              <FoodArt kind={item.image} />
              <div>
                <strong>{item.name}</strong>
                <small>
                  {item.skuName} × {item.quantity}
                  {item.note && ` · ${item.note}`}
                </small>
              </div>
              <b>{money(item.price * item.quantity)}</b>
            </div>
          ))}
        </div>
        {card.reason && <p className="agent-reason">{card.reason}</p>}
        {card.snapshot.appliedCoupon && (
          <p className="agent-coupon">
            {card.snapshot.appliedCoupon.name} · 满{" "}
            {money(card.snapshot.appliedCoupon.threshold)} 减{" "}
            {money(card.snapshot.appliedCoupon.discount)}
          </p>
        )}
        <Fees snapshot={card.snapshot} />
        <p className="agent-delivery">
          配送至 {card.snapshot.address.label} · {card.snapshot.address.detail}
        </p>
        <p className="agent-delivery">
          <Clock size={13} />
          预计约 {card.snapshot.etaMinutes} 分钟 · 模拟
        </p>
        {card.orderId ? (
          <>
            <p className="agent-paid">
              {card.order?.paymentState === "REFUNDED"
                ? "已退款"
                : (deliveryLabel(card.order) ??
                  fulfillment[card.order?.fulfillmentState ?? ""] ??
                  "订单状态已更新")}
            </p>
            <button
              className="primary full"
              onClick={() => onOrder(card.orderId!)}
            >
              查看订单
            </button>
          </>
        ) : (
          <>
            {editable && (
              <div className="agent-card-actions">
                <button
                  className="secondary"
                  disabled={!!acting}
                  onClick={() => {
                    setInput("帮我调整这个选餐方案：");
                    composer.current?.focus();
                  }}
                >
                  换菜 / 换券
                </button>
                <button
                  className="primary"
                  disabled={!!acting}
                  onClick={() => void action(card, "pay")}
                >
                  {acting === card.cardId
                    ? "正在核实…"
                    : `确认并支付 ${money(card.snapshot.fees.total)}`}
                </button>
              </div>
            )}
            {(expired || staleCards.has(card.cardId)) &&
              card.status !== "SUPERSEDED" && (
                <>
                  <button
                    className="secondary full"
                    disabled={!!acting}
                    onClick={() => void action(card, "refresh")}
                  >
                    重新核价
                  </button>
                  <button
                    className="text-button full"
                    onClick={() => {
                      setInput("帮我调整这个选餐方案：");
                      composer.current?.focus();
                    }}
                  >
                    换一个方案
                  </button>
                </>
              )}
            {editable && (
              <small className="agent-expiry">
                报价有效至 {timestamp(card.expiresAt)} · 尚未锁定库存
              </small>
            )}
          </>
        )}
      </article>
    );
  }
  return (
    <section className="chat-page">
      <aside className="chat-history">
        <div className="chat-history-head">
          <MessageCircle size={20} />
          <strong>选餐助手</strong>
          <button
            className="icon-button"
            aria-label="新建会话"
            onClick={() => select(null)}
          >
            <Plus size={19} />
          </button>
        </div>
        <p>把想吃的告诉我。</p>
        <button className="secondary full" onClick={() => select(null)}>
          开始新的选餐
        </button>
        <div className="chat-conversations">
          {conversations.data?.map((c) => (
            <button
              key={c.id}
              className={c.id === conversationId ? "active" : ""}
              onClick={() => select(c.id)}
            >
              {c.title}
            </button>
          ))}
        </div>
      </aside>
      <div className="chat-workspace">
        <header className="chat-top">
          <div>
            <span className="eyebrow">YOUR MEAL COMPANION</span>
            <h1>今天想怎么吃？</h1>
          </div>
          <span className="chat-connection">
            {connected
              ? "会话已连接"
              : conversationId
                ? "正在同步"
                : "随时开始"}
          </span>
        </header>
        <div ref={thread} className="chat-thread" aria-live="polite">
          {!conversationId && (
            <div className="chat-welcome">
              <span>
                <Utensils size={30} />
              </span>
              <h2>一顿合心意的饭，从一句话开始。</h2>
              <p>
                告诉我预算、口味或想吃什么，我会比较菜品和优惠，把费用算清楚。
              </p>
              <div>
                {["25元以内，想吃不辣的午饭", "想吃面，帮我看看能用什么券"].map(
                  (text) => (
                    <button
                      key={text}
                      onClick={() => {
                        setInput(text);
                        composer.current?.focus();
                      }}
                    >
                      {text}
                    </button>
                  ),
                )}
              </div>
              <small>方案准备好后，由你确认支付。</small>
            </div>
          )}
          {view.isError && (
            <p className="chat-notice">
              会话暂时无法加载。
              <button onClick={() => void view.refetch()}>重试</button>
            </p>
          )}
          {events.map((event) => {
            if (event.type === "message")
              return (
                <div
                  key={event.seq}
                  className={`chat-message ${event.data.role === "user" ? "from-user" : "from-agent"}`}
                >
                  <small>
                    {event.data.role === "user" ? "你" : "选餐助手"}
                  </small>
                  <p>{event.data.text}</p>
                </div>
              );
            if (event.type === "card.upsert") {
              const id = (event.data.card as Card).cardId;
              if (seenCards.has(id)) return null;
              seenCards.add(id);
              const card = cards.get(id);
              return card ? cardView(card) : null;
            }
            if (event.type === "preference.proposed") {
              const incoming = event.data.proposal as PreferenceProposal;
              if (seenProposals.has(incoming.id)) return null;
              seenProposals.add(incoming.id);
              return proposalView(
                view.data?.proposals?.find((p) => p.id === incoming.id) ??
                  incoming,
              );
            }
            if (event.type === "skill.loaded")
              return (
                <p className="chat-fact" key={event.seq}>
                  已使用
                  {event.data.skillId === "coupon-selection"
                    ? "优惠核对"
                    : "选餐比较"}
                  方法
                </p>
              );
            if (event.type === "memory.recalled") {
              const matches = event.data.memories as {
                id: string;
                summary: string;
                observedAt: string;
              }[];
              return matches.length ? (
                <details className="chat-memory-fact" key={event.seq}>
                  <summary>本轮读取了 {matches.length} 条相关记忆</summary>
                  {matches.map((m) => (
                    <p key={m.id}>
                      {m.summary}
                      <small> · {timestamp(m.observedAt)}</small>
                    </p>
                  ))}
                </details>
              ) : null;
            }
            if (event.type === "profile.changed")
              return (
                <p className="chat-fact" key={event.seq}>
                  长期偏好已更新，请按新偏好重新发起推荐。
                </p>
              );
            return null;
          })}
          {running &&
            streamText?.runId === lastState?.runId &&
            streamText?.text && (
              <div className="chat-message from-agent">
                <small>选餐助手</small>
                <p>{streamText.text}</p>
              </div>
            )}
          {running && (
            <div className="chat-progress">
              <LoaderCircle size={17} className="spin" />
              <span>
                {runState === "QUEUED"
                  ? "正在等待选餐服务…"
                  : progress
                    ? `${toolNames[progress.data.name] ?? "查询"}完成，继续为你挑选…`
                    : "正在了解你的需求、比较菜品…"}
              </span>
            </div>
          )}
          {["FAILED", "CANCELLED"].includes(runState) &&
            (lastState?.data.message || view.data?.run?.errorMessage) && (
              <p className="chat-notice" role="status">
                {lastState?.data.message || view.data?.run?.errorMessage}
              </p>
            )}
        </div>
        <div className="chat-compose-wrap">
          {notice && (
            <p className="chat-notice" role="status">
              {notice}
            </p>
          )}
          {pending && (
            <p className="chat-notice">
              上次消息结果尚未确认。
              <button disabled={sending} onClick={() => void send(pending)}>
                用原请求重试
              </button>
            </p>
          )}
          <form
            className="chat-compose"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <textarea
              ref={composer}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={4000}
              placeholder="例如：25元以内，不辣，想吃米饭…"
              aria-label="告诉助手你的选餐需求"
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <div>
              <label>
                送到
                <select
                  value={addressId || addresses[0]?.id || ""}
                  onChange={(e) => setAddressId(Number(e.target.value))}
                  aria-label="选餐收货地址"
                >
                  {addresses.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label} · {a.recipient}
                    </option>
                  ))}
                </select>
              </label>
              <div>
                {running && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={sending}
                    onClick={() =>
                      void api(
                        `/agent/conversations/${conversationId}/cancel`,
                        { method: "POST" },
                      )
                        .then(() => view.refetch())
                        .catch((e) => setNotice(e.message))
                    }
                  >
                    <Square size={13} />
                    停止
                  </button>
                )}
                <button
                  type="submit"
                  className="primary chat-send"
                  disabled={sending || !input.trim() || !!pending}
                  aria-label="发送消息"
                >
                  {sending ? (
                    <LoaderCircle size={18} className="spin" />
                  ) : (
                    <ArrowUp size={19} />
                  )}
                </button>
              </div>
            </div>
          </form>
          <small className="chat-footnote">
            餐品与费用以选餐卡片为准，支付始终由你确认。
          </small>
        </div>
      </div>
    </section>
  );
}
