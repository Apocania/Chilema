import {
  createContext,
  useContext,
  useState,
  useRef,
  useMemo,
  useEffect,
  type ReactNode,
} from "react";
import { useLocation } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, transaction } from "@/lib/api";
import { useShop } from "@/features/cart/ShopContext";
import type { Order, User, Address } from "@/types";
import type {
  AgentEvent,
  Conversation,
  Card,
  ConversationView,
  PendingMessage,
  PreferenceProposal,
} from "./model";
function useAssistantSession(
  user: User,
  addresses: Address[],
  onChanged: () => Promise<void>,
  active: boolean,
) {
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
    enabled: active,
    queryKey: ["agent-conversations", user.id],
    queryFn: () => api<Conversation[]>("/agent/conversations"),
  });
  const view = useQuery({
    queryKey: ["agent-conversation", user.id, conversationId],
    queryFn: () =>
      api<ConversationView>(`/agent/conversations/${conversationId}`),
    enabled: active && !!conversationId,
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
    if (!active || !conversationId) return;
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
  }, [active, conversationId, user.id, qc]);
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

  return {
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
    action,
    preferenceAction,
    staleCards,
    conversationId,
    addresses,
  };
}
const Session = createContext<ReturnType<typeof useAssistantSession> | null>(
  null,
);
export function useAssistant() {
  const value = useContext(Session);
  if (!value) throw new Error("Missing assistant session");
  return value;
}
export function AssistantSessionProvider({
  children,
}: {
  children: ReactNode;
}) {
  const shop = useShop(),
    location = useLocation(),
    active = location.pathname === "/assistant" || shop.sheet === "assistant";
  const session = useAssistantSession(
    shop.user!,
    shop.address
      ? [
          shop.address,
          ...shop.addresses.filter((a) => a.id !== shop.address!.id),
        ]
      : shop.addresses,
    shop.refresh,
    active,
  );
  useEffect(() => {
    if (shop.assistantPrompt && active) session.setInput(shop.assistantPrompt);
  }, [shop.assistantPrompt, active]);
  return <Session.Provider value={session}>{children}</Session.Provider>;
}
