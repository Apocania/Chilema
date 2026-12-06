export type User = { id: number; username: string; displayName: string };
export type Store = {
  id: number;
  name: string;
  category: string;
  description: string;
  image: string;
  open: boolean;
  deliveryFee: number;
  packagingFee: number;
  minSpend: number;
  discountThreshold: number;
  discountAmount: number;
  etaMinutes: number;
};
export type Sku = {
  id: number;
  name: string;
  price: number;
  available: number;
};
export type Product = {
  id: number;
  storeId: number;
  name: string;
  description: string;
  category: string;
  tags: string[];
  image: string;
  skus: Sku[];
};
export type CartItem = {
  skuId: number;
  productId: number;
  name: string;
  skuName: string;
  price: number;
  quantity: number;
  note: string;
  image: string;
  available?: number;
};
export type Cart = {
  version: number;
  storeId: number | null;
  items: CartItem[];
};
export type Address = {
  id: number;
  label: string;
  recipient: string;
  detail: string;
};
export type Coupon = {
  id: number;
  storeId: number;
  name: string;
  threshold: number;
  discount: number;
  expiresAt: string;
  userCouponId: number | null;
  state: string;
};
export type Fees = {
  subtotal: number;
  packagingFee: number;
  deliveryFee: number;
  storeDiscount: number;
  couponDiscount: number;
  total: number;
};
export type Snapshot = {
  storeId: number;
  storeName: string;
  items: CartItem[];
  address: Address;
  fees: Fees;
  couponId: number | null;
  appliedCoupon?: {
    id: number;
    name: string;
    threshold: number;
    discount: number;
  } | null;
  etaMinutes: number;
  etaSimulated: boolean;
};
export type Quote = {
  quoteId: string;
  cartVersion: number;
  expiresAt: string;
  snapshot: Snapshot;
};
export type Order = {
  id: string;
  storeId: number;
  paymentState: "PENDING" | "PAID" | "CLOSED" | "REFUNDED";
  fulfillmentState: string;
  total: number;
  snapshot: Snapshot;
  createdAt: string;
  expiresAt: string;
  paidAt: string | null;
  version: number;
  history: { state: string; description: string; at: string }[];
};
export type Ledger = {
  id: number;
  type: string;
  orderId: string;
  amount: number;
  balanceAfter: number;
  createdAt: string;
};
