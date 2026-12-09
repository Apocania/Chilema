import {
  createContext,
  useContext,
  useRef,
  useState,
  useEffect,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { api, ApiError, pendingOperation } from "@/lib/api";
import type { AuthState } from "@/features/auth/AuthProvider";
import type { Address, Cart, Coupon, Order, Product, Store } from "@/types";
const emptyCart: Cart = { version: 0, storeId: null, items: [] };
export type SheetName =
  | "auth"
  | "address"
  | "cart"
  | "assistant"
  | "search"
  | "onboard"
  | null;
function useShopModel(auth: AuthState) {
  const { user } = auth,
    qc = useQueryClient(),
    navigate = useNavigate();
  const [sheet, setSheet] = useState<SheetName>(null),
    [product, setProduct] = useState<Product | null>(null);
  const [assistantPrompt, setAssistantPrompt] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(auth.notice);
  const lock = useRef(false);
  const [recovery, setRecovery] = useState(() => pendingOperation(user?.id));
  const [selectedAddress, setSelectedAddress] = useState(0);
  const [switchRequest, setSwitchRequest] = useState<{
    target: string;
    perform: () => Promise<void>;
  } | null>(null);
  const storesQuery = useQuery({
    queryKey: ["stores"],
    queryFn: ({ signal }) => api<Store[]>("/stores", { signal }),
    refetchInterval: 30000,
  });
  const cartQuery = useQuery({
    queryKey: ["cart", user?.id],
    queryFn: ({ signal }) => api<Cart>("/cart", { signal }),
    enabled: !!user,
  });
  const addressQuery = useQuery({
    queryKey: ["addresses", user?.id],
    queryFn: ({ signal }) => api<Address[]>("/addresses", { signal }),
    enabled: !!user,
  });
  const couponQuery = useQuery({
    queryKey: ["coupons", user?.id],
    queryFn: ({ signal }) => api<Coupon[]>("/coupons", { signal }),
    enabled: !!user,
  });
  const wallet = useQuery({
    queryKey: ["wallet", user?.id],
    queryFn: ({ signal }) => api<{ balance: number }>("/wallet", { signal }),
    enabled: !!user,
  });
  const orders = useQuery({
    queryKey: ["orders", user?.id],
    queryFn: ({ signal }) => api<Order[]>("/orders", { signal }),
    enabled: !!user,
    refetchInterval: 5000,
  });
  const cart = cartQuery.data ?? emptyCart,
    stores = storesQuery.data ?? [],
    addresses = addressQuery.data ?? [],
    coupons = couponQuery.data ?? [];
  const address =
    addresses.find((a) => a.id === selectedAddress) ??
    addresses.find((a) => a.isDefault) ??
    addresses[0];
  const cartStore = stores.find((s) => s.id === cart.storeId);
  const quantity = cart.items.reduce((sum, i) => sum + i.quantity, 0),
    subtotal = cart.items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 6500);
    return () => clearTimeout(t);
  }, [notice]);
  async function refresh() {
    await Promise.all(
      [
        "cart",
        "addresses",
        "wallet",
        "ledger",
        "orders",
        "order",
        "coupons",
        "stores",
        "menu",
      ].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    );
    setRecovery(pendingOperation(user?.id));
  }
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "操作失败，请重试");
      if (error instanceof ApiError && error.code === "CART_CHANGED")
        await cartQuery.refetch();
    } finally {
      setRecovery(pendingOperation(user?.id));
      lock.current = false;
      setBusy(false);
    }
  }
  function openSheet(s: SheetName) {
    setSheet(
      !user &&
        (s === "address" ||
          s === "cart" ||
          s === "assistant" ||
          s === "onboard")
        ? "auth"
        : s,
    );
  }
  function assistant(prompt = "") {
    setAssistantPrompt(prompt);
    openSheet("assistant");
  }
  function choose(p: Product) {
    if (!user) {
      openSheet("auth");
      return;
    }
    setProduct(p);
  }
  function cross(storeId: number, perform: () => Promise<void>) {
    if (cart.storeId && cart.storeId !== storeId) {
      setSwitchRequest({
        target: stores.find((s) => s.id === storeId)?.name ?? "目标门店",
        perform,
      });
      return;
    }
    void run(perform);
  }
  async function change(
    skuId: number,
    qty: number,
    note: string,
    replaceStore = false,
    version = cart.version,
  ) {
    const next = await api<Cart>("/cart", {
      method: "PATCH",
      body: JSON.stringify({
        version,
        skuId,
        quantity: qty,
        note,
        replaceStore,
      }),
    });
    qc.setQueryData(["cart", user?.id], next);
    return next;
  }
  async function claim(c: Coupon) {
    if (!user) {
      setSheet("auth");
      return;
    }
    await api("/coupons/" + c.id + "/claims", { method: "POST" });
    await couponQuery.refetch();
    toast.success("已领取" + c.name);
  }
  return {
    auth,
    user,
    qc,
    navigate,
    storesQuery,
    stores,
    cartQuery,
    cart,
    cartStore,
    subtotal,
    quantity,
    addresses,
    address,
    addressQuery,
    selectAddress: setSelectedAddress,
    coupons,
    couponQuery,
    wallet,
    orders,
    sheet,
    setSheet,
    openSheet,
    product,
    setProduct,
    choose,
    assistantPrompt,
    assistant,
    switchRequest,
    setSwitchRequest,
    cross,
    busy,
    notice,
    setNotice,
    recovery,
    refresh,
    run,
    change,
    claim,
  };
}
const Context = createContext<ReturnType<typeof useShopModel> | null>(null);
export function ShopProvider({
  auth,
  children,
}: {
  auth: AuthState;
  children: ReactNode;
}) {
  return (
    <Context.Provider value={useShopModel(auth)}>{children}</Context.Provider>
  );
}
export function useShop() {
  const shop = useContext(Context);
  if (!shop) throw new Error("Missing ShopProvider");
  return shop;
}
export function useMenu(storeId?: number) {
  return useQuery({
    queryKey: ["menu", storeId ?? "all"],
    queryFn: ({ signal }) =>
      api<{ store?: Store; products: Product[] }>(
        storeId ? "/stores/" + storeId + "/menu" : "/menu",
        { signal },
      ),
    refetchInterval: 30000,
  });
}
