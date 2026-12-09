import {
  Utensils,
  ArrowUp,
  Plus,
  LoaderCircle,
  MessageCircle,
  Square,
} from "lucide-react";
import { api, timestamp } from "@/lib/api";
import { toolNames, type Card, type PreferenceProposal } from "./model";
import { AgentOrderCard } from "./AgentOrderCard";
import { PreferenceProposalCard } from "./PreferenceProposalCard";
import { useAssistant } from "./useAssistantSession";
import "@/styles/chat.css";
export default function AssistantWorkspace() {
  const {
    input,
    setInput,
    addressId,
    setAddressId,
    sending,
    acting,
    notice,
    setNotice,
    connected,
    streamText,
    pending,
    thread,
    composer,
    conversations,
    view,
    events,
    cards,
    lastState,
    runState,
    running,
    progress,
    select,
    send,
    conversationId,
    addresses,
  } = useAssistant();
  const seenCards = new Set<string>(),
    seenProposals = new Set<string>();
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
          {events.some((e) => e.type === "tool.completed") && (
            <details className="tool-evidence">
              <summary>
                已完成{" "}
                {events.filter((e) => e.type === "tool.completed").length}{" "}
                次选餐核对 · 展开依据
              </summary>
              <ul>
                {events
                  .filter((e) => e.type === "tool.completed")
                  .map((e) => (
                    <li key={e.seq}>
                      {toolNames[e.data.name] ?? "核对选餐条件"}
                    </li>
                  ))}
              </ul>
            </details>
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
              return card ? <AgentOrderCard card={card} key={id} /> : null;
            }
            if (event.type === "preference.proposed") {
              const incoming = event.data.proposal as PreferenceProposal;
              if (seenProposals.has(incoming.id)) return null;
              seenProposals.add(incoming.id);
              return (
                <PreferenceProposalCard
                  key={incoming.id}
                  proposal={
                    view.data?.proposals?.find((p) => p.id === incoming.id) ??
                    incoming
                  }
                />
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
                  <summary>已参考你的 {matches.length} 条口味习惯</summary>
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
