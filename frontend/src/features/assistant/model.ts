import type { Order, Snapshot } from "@/types";
export type AgentEvent = {
  seq: number;
  runId: string;
  type: string;
  data: Record<string, any>;
  at: string;
};
export type Conversation = { id: string; title: string; updatedAt: string };
export type Card = {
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
export type Run = { id: string; state: string; errorMessage?: string };
export type PreferenceProposal = {
  id: string;
  key: string;
  value: string;
  scene: string;
  revision: number;
  status: string;
  expiresAt: string;
};
export type ConversationView = {
  id: string;
  events: AgentEvent[];
  cards: Card[];
  run: Run | null;
  proposals?: PreferenceProposal[];
};
export type PendingMessage = {
  conversationId: string;
  text: string;
  requestKey: string;
  addressId: number | null;
};
export const toolNames: Record<string, string> = {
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
export const fulfillment: Record<string, string> = {
  NOT_STARTED: "等待店铺接单",
  ACCEPTED: "已接单",
  PREPARING: "正在备餐",
  READY_FOR_PICKUP: "已出餐，等待骑手",
  DELIVERING: "配送途中",
  COMPLETED: "已送达",
};
