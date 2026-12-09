import type { Address } from "@/types";
export type Task = {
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
export type Active = Task & {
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
