import type { Address } from "@/types";

export type RiderProfile = {
  acceptingTasks: boolean;
  todayDeliveredCount: number;
  totalDeliveredCount: number;
  avgDeliveryMinutes: number;
  openHallCount: number;
};

export type TaskEvent = {
  action: string;
  fromStatus: string | null;
  toStatus: string;
  note: string | null;
  at: string;
};

export type Task = {
  id: string;
  shortId?: string;
  version: number;
  status: string;
  storeName: string;
  storeImage?: string;
  pickupPoint: string;
  itemKinds: number;
  totalQuantity?: number;
  deliveryFee?: number;
  etaMinutes?: number;
  durationMinutes?: number | null;
  createdAt: string;
  claimedAt?: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
};

export type Active = Task & {
  address: Address;
  issue: string | null;
  resolution: string | null;
  events?: TaskEvent[];
  items: {
    skuId: number;
    name: string;
    skuName: string;
    quantity: number;
    note: string;
    image?: string;
  }[];
};

export type HistoryRange = "all" | "today";
export type RiderTab = "available" | "current" | "history";
