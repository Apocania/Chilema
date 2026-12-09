export type User = {
  id: number;
  username: string;
  displayName: string;
  role?: "CONSUMER" | "MERCHANT";
  merchantStoreIds?: number[];
  canDeliver?: boolean;
};
export type Store = {
  id: number;
  name: string;
  category: string;
  description: string;
  image: string;
  open: boolean;
  autoAccept?: boolean;
  deliveryFee: number;
  packagingFee: number;
  monthlySales?: number;
  minSpend: number;
  discountThreshold: number;
  discountAmount: number;
  etaMinutes: number;
  fulfillmentMode?: "SIMULATED" | "MERCHANT";
  version?: number;
};
export type Sku = {
  id: number;
  name: string;
  price: number;
  available: number;
  specValues?: SpecValues;
};
export type SpecType = "PORTION" | "SWEETNESS" | "SPICE" | "ICE";
export type SpecValues = Partial<Record<SpecType, string>>;
export type SpecGroup = {
  type: SpecType;
  options: { id: string; label: string }[];
};
export type Product = {
  id: number;
  storeId: number;
  name: string;
  description: string;
  category: string;
  tags: string[];
  image: string;
  monthlySales?: number;
  specGroups?: SpecGroup[];
  specVersion?: number;
  ingredientsKnown?: boolean;
  ingredients?: string[];
  attributesVersion?: number;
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
  isDefault?: boolean;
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
  deliveryMode?: "SIMULATED" | "RIDER";
  deliverySummary?: {
    status: string;
    version: number;
    hasIssue: boolean;
    updatedAt: string;
    readyAt?: string;
    claimedAt?: string | null;
    pickedUpAt?: string | null;
    deliveredAt?: string | null;
  } | null;
  deliveryTaskId?: string | null;
  deliveryIssue?: string | null;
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
export type MerchantStoreStats = {
  pendingAccept: number;
  inProgress: number;
  paidOrders: number;
  paidRevenue: number;
};
export type MerchantStore = Store & {
  fulfillmentMode: "SIMULATED" | "MERCHANT";
  version: number;
  stats: MerchantStoreStats;
  deliveryMode?: "SIMULATED" | "RIDER";
  pickupPoint?: string | null;
};
export type MerchantSku = {
  id: number;
  name: string;
  price: number;
  version: number;
  onHand: number;
  reserved: number;
  available: number;
  specValues?: SpecValues;
  enabled?: boolean;
};
export type MerchantProduct = {
  id: number;
  storeId: number;
  name: string;
  description: string;
  category: string;
  tags: string[];
  image: string;
  active: boolean;
  specGroups?: SpecGroup[];
  specVersion?: number;
  ingredientsKnown: boolean;
  ingredients: string[];
  attributesVersion: number;
  skus: MerchantSku[];
};
export type MerchantCatalog = {
  store: Store & { fulfillmentMode: "SIMULATED" | "MERCHANT"; version: number };
  products: MerchantProduct[];
};
export type MerchantAuditLog = {
  id: number;
  username: string;
  displayName: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt: string;
};
export type MerchantDailyPoint = {
  date: string;
  fullDate: string;
  paidOrders: number;
  paidRevenue: number;
};
export type MerchantTopProduct = {
  id: number;
  name: string;
  image: string;
  category: string;
  minPrice: number;
  totalAvailable: number;
  sales30d: number;
  lowStock: boolean;
};
export type MerchantAnalytics = {
  days: number;
  dailyTrend: MerchantDailyPoint[];
  topProducts: MerchantTopProduct[];
  statusBreakdown: {
    pendingAccept: number;
    preparing: number;
    readyForPickup: number;
    delivering: number;
    openIssues: number;
    todayOrders: number;
    todayRevenue: number;
  };
};
