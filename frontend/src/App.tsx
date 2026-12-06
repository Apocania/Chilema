import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  Clock,
  Leaf,
  LoaderCircle,
  LogOut,
  MapPin,
  Minus,
  Plus,
  Receipt,
  Search,
  ShoppingBag,
  Store as StoreIcon,
  Truck,
  Utensils,
  Wallet,
  X,
  CircleAlert,
  MessageCircle,
} from "lucide-react";
import {
  api,
  ApiError,
  money,
  pendingOperation,
  recoverOperation,
  timestamp,
  transaction,
} from "./api";
import type {
  Address,
  Cart,
  CartItem,
  Coupon,
  Ledger,
  Order,
  Product,
  Quote,
  Snapshot,
  Store,
  User,
} from "./types";
import { FoodArt } from "./FoodArt";
import ChatPanel from "./ChatPanel";
import { Fees } from "./CheckoutFees";
import ProfilePanel from "./ProfilePanel";

const MerchantPanel = lazy(() => import("./MerchantPanel"));

const emptyCart: Cart = { version: 0, storeId: null, items: [] };
const statusText: Record<string, string> = {
  PENDING: "等待付款",
  PAID: "付款成功",
  CLOSED: "订单已关闭",
  REFUNDED: "已退款",
  NOT_STARTED: "等待店铺接单",
  ACCEPTED: "店铺已接单",
  PREPARING: "正在备餐",
  DELIVERING: "配送途中",
  COMPLETED: "已送达",
  CANCELLED: "已取消",
};
function Dialog({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const scroll = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.querySelector<HTMLElement>("button,input,select")?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab") {
        const elements = ref.current?.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input,select,textarea,a[href]",
        );
        if (!elements?.length) return;
        const first = elements[0],
          last = elements[elements.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      document.body.style.overflow = scroll;
      previous?.focus();
    };
  }, [onClose]);
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`dialog ${wide ? "wide" : ""}`}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon-button" onClick={onClose} aria-label="关闭">
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}
function Empty({
  icon,
  children,
  action,
}: {
  icon: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <p>{children}</p>
      {action}
    </div>
  );
}
function Countdown({ until }: { until: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const sec = Math.max(0, Math.ceil((new Date(until).getTime() - now) / 1000));
  return (
    <span>
      {sec === 0
        ? "支付时间已到，正在核实状态"
        : `请在 ${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")} 内支付`}
    </span>
  );
}
function FoodCard({
  product,
  store,
  index,
  requestId,
  onChoose,
  track,
}: {
  product: Product;
  store?: Store;
  index: number;
  requestId: string;
  onChoose: () => void;
  track: (p: Product, index: number, id: string, type: string) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const emitted = useRef("");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        clearTimeout(timer);
        if (
          entries[0]?.intersectionRatio >= 0.5 &&
          emitted.current !== requestId
        )
          timer = setTimeout(() => {
            emitted.current = requestId;
            track(product, index, requestId, "EXPOSURE");
          }, 1000);
      },
      { threshold: [0.5] },
    );
    if (ref.current) observer.observe(ref.current);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [requestId, product, index, track]);
  const available = product.skus.some((s) => s.available > 0);
  const price = Math.min(...product.skus.map((s) => s.price));
  return (
    <article ref={ref} className={`food-card ${available ? "" : "sold-out"}`}>
      <button
        className="food-image"
        onClick={() => {
          track(product, index, requestId, "CLICK");
          onChoose();
        }}
        aria-label={`查看${product.name}`}
      >
        <FoodArt kind={product.image} />
        {!available && <span className="sold-label">今日售罄</span>}
      </button>
      <div className="food-copy">
        <small>{store?.name ?? product.category}</small>
        <h3>
          <button onClick={onChoose}>{product.name}</button>
        </h3>
        <p>{product.description}</p>
        <div className="food-bottom">
          <strong>
            {money(price)}
            <small>{product.skus.length > 1 ? " 起" : ""}</small>
          </strong>
          <button
            className="add-button"
            disabled={!available}
            onClick={onChoose}
            aria-label={`选择${product.name}`}
          >
            <Plus size={19} />
          </button>
        </div>
      </div>
    </article>
  );
}

export default function App() {
  const qc = useQueryClient();
  const [page, setPage] = useState<
    "home" | "orders" | "wallet" | "chat" | "profile" | "merchant"
  >("home");
  const [storeId, setStoreId] = useState<number | null>(() => {
    const id = Number(new URLSearchParams(location.search).get("labStore"));
    return import.meta.env.VITE_LAB === "true" &&
      Number.isSafeInteger(id) &&
      id > 0
      ? id
      : null;
  });
  const [category, setCategory] = useState("全部");
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [login, setLogin] = useState(false);
  const [username, setUsername] = useState("demo");
  const [password, setPassword] = useState("chilema123");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [product, setProduct] = useState<Product | null>(null);
  const [skuId, setSkuId] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const [checkout, setCheckout] = useState(false);
  const [addressId, setAddressId] = useState(0);
  const [couponId, setCouponId] = useState<number | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState("");
  const [quoteRevision, setQuoteRevision] = useState(0);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [recovery, setRecovery] = useState(pendingOperation);
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api<User>("/auth/session"),
  });
  const user = me.data;
  const stores = useQuery({
    queryKey: ["stores"],
    queryFn: () => api<Store[]>("/stores"),
  });
  const menu = useQuery({
    queryKey: ["menu", storeId, search],
    queryFn: () =>
      api<{ store: Store | null; products: Product[] }>(
        search
          ? `/menu?q=${encodeURIComponent(search)}${storeId ? `&storeId=${storeId}` : ""}`
          : storeId
            ? `/stores/${storeId}/menu`
            : "/menu",
      ),
  });
  const cartQuery = useQuery({
    queryKey: ["cart", user?.id],
    queryFn: () => api<Cart>("/cart"),
    enabled: !!user,
  });
  const cart = cartQuery.data ?? emptyCart;
  const addresses = useQuery({
    queryKey: ["addresses", user?.id],
    queryFn: () => api<Address[]>("/addresses"),
    enabled: !!user,
  });
  const coupons = useQuery({
    queryKey: ["coupons", user?.id],
    queryFn: () => api<Coupon[]>("/coupons"),
    enabled: !!user,
  });
  const wallet = useQuery({
    queryKey: ["wallet", user?.id],
    queryFn: () => api<{ balance: number }>("/wallet"),
    enabled: !!user,
  });
  const ledger = useQuery({
    queryKey: ["ledger", user?.id],
    queryFn: () => api<Ledger[]>("/wallet/ledger"),
    enabled: !!user && page === "wallet",
  });
  const orderList = useQuery({
    queryKey: ["orders", user?.id],
    queryFn: () => api<Order[]>("/orders"),
    enabled: !!user && page === "orders",
    refetchInterval: 5000,
  });
  const orderQuery = useQuery({
    queryKey: ["order", user?.id, orderId],
    queryFn: () => api<Order>(`/orders/${orderId}`),
    enabled: !!user && !!orderId,
    refetchInterval: 3000,
  });
  const order = orderQuery.data;
  const selectedStore = stores.data?.find((s) => s.id === storeId);
  const cartStore = stores.data?.find((s) => s.id === cart.storeId);
  const resolvedAddress = addressId || addresses.data?.[0]?.id || 0;
  const totalQuantity = cart.items.reduce((n, i) => n + i.quantity, 0);
  const subtotal = cart.items.reduce((n, i) => n + i.price * i.quantity, 0);
  const requestId = useMemo(
    () => crypto.randomUUID(),
    [menu.dataUpdatedAt, storeId, search],
  );
  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), 250);
    return () => clearTimeout(timer);
  }, [input]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 6500);
    return () => clearTimeout(timer);
  }, [notice]);
  const refresh = async () => {
    await Promise.all(
      [
        "stores",
        "cart",
        "wallet",
        "ledger",
        "orders",
        "order",
        "coupons",
        "menu",
      ].map((key) => qc.invalidateQueries({ queryKey: [key] })),
    );
    setRecovery(pendingOperation());
  };
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "操作未完成，请重试");
      setRecovery(pendingOperation());
      if (e instanceof ApiError) {
        if (e.status === 401) setLogin(true);
        if (e.code === "CART_CHANGED")
          void qc.invalidateQueries({ queryKey: ["cart", user?.id] });
        if (e.code === "PRICE_CHANGED" || e.code === "QUOTE_EXPIRED")
          setQuoteRevision((v) => v + 1);
      }
    } finally {
      setBusy(false);
    }
  }
  const track = useCallback(
    (p: Product, index: number, id: string, type: string) => {
      if (!user) return;
      void api("/behavior-events/batch", {
        method: "POST",
        body: JSON.stringify({
          events: [
            {
              eventId: crypto.randomUUID(),
              type,
              productId: p.id,
              requestId: id,
              position: index,
              scene: search ? "search" : storeId ? "store-menu" : "home",
              price: Math.min(...p.skus.map((s) => s.price)),
              occurredAt: new Date().toISOString(),
            },
          ],
        }),
      }).catch(() => {});
    },
    [user, search, storeId],
  );
  function choose(p: Product) {
    if (!user) {
      setLogin(true);
      return;
    }
    setProduct(p);
    setSkuId(p.skus.find((s) => s.available > 0)?.id ?? p.skus[0].id);
    setQuantity(1);
    setNote("");
    track(p, 0, requestId, "VIEW");
  }
  async function updateItem(
    item: { skuId: number; quantity: number; note?: string },
    replaceStore = false,
  ) {
    const updated = await api<Cart>("/cart", {
      method: "PATCH",
      body: JSON.stringify({
        version: cart.version,
        ...item,
        note: item.note ?? "",
        replaceStore,
      }),
    });
    qc.setQueryData(["cart", user?.id], updated);
    setQuote(null);
  }
  function go(
    next: "home" | "orders" | "wallet" | "chat" | "profile" | "merchant",
  ) {
    if (next !== "home" && !user) {
      setLogin(true);
      return;
    }
    if (next === "merchant" && user?.role !== "MERCHANT") {
      setNotice("仅商家账号可进入商家工作台");
      return;
    }
    setPage(next);
    setStoreId(null);
    setInput("");
  }
  useEffect(() => {
    if (!checkout || !user || !resolvedAddress || !cart.items.length) return;
    let current = true;
    setQuoting(true);
    setQuote(null);
    setQuoteError("");
    api<Quote>("/quotes", {
      method: "POST",
      body: JSON.stringify({ addressId: resolvedAddress, couponId }),
    })
      .then((value) => {
        if (current) setQuote(value);
      })
      .catch((e) => {
        if (current) setQuoteError(e.message);
      })
      .finally(() => {
        if (current) setQuoting(false);
      });
    return () => {
      current = false;
    };
  }, [checkout, resolvedAddress, couponId, cart.version, user, quoteRevision]);
  const filteredStores = (stores.data ?? []).filter(
    (s) => category === "全部" || s.category === category,
  );
  const products = (menu.data?.products ?? []).filter(
    (p) =>
      storeId ||
      category === "全部" ||
      filteredStores.some((s) => s.id === p.storeId),
  );
  const closeProduct = useCallback(() => setProduct(null), []);
  const closeLogin = useCallback(() => setLogin(false), []);
  const closeCart = useCallback(() => setCartOpen(false), []);
  const closeCheckout = useCallback(() => setCheckout(false), []);
  const closeOrder = useCallback(() => setOrderId(null), []);

  const cartContent = cartQuery.isError ? (
    <Empty
      icon={<CircleAlert />}
      action={
        <button className="secondary" onClick={() => void cartQuery.refetch()}>
          重试
        </button>
      }
    >
      购物车暂未加载
    </Empty>
  ) : cartQuery.isPending && user ? (
    <Empty icon={<LoaderCircle className="spin" />}>正在读取购物车</Empty>
  ) : (
    <>
      <div className="cart-store">
        <ShoppingBag size={17} />
        <strong>{cartStore?.name ?? "你的购物车"}</strong>
        {cart.items.length > 0 && (
          <button
            className="text-button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const value = await api<Cart>(`/cart?version=${cart.version}`, {
                  method: "DELETE",
                });
                qc.setQueryData(["cart", user?.id], value);
              })
            }
          >
            清空
          </button>
        )}
      </div>
      {cart.items.length === 0 ? (
        <Empty icon={<ShoppingBag size={28} />}>
          还没有选餐品
          <br />
          <small>挑几道喜欢的，好好吃一顿。</small>
        </Empty>
      ) : (
        <>
          <div className="cart-items">
            {cart.items.map((i) => (
              <div className="cart-item" key={i.skuId}>
                <div className="cart-thumb">
                  <FoodArt kind={i.image} />
                </div>
                <div className="cart-item-copy">
                  <strong>{i.name}</strong>
                  <small>
                    {i.skuName}
                    {i.note ? ` · ${i.note}` : ""}
                  </small>
                  <b>{money(i.price)}</b>
                </div>
                <div className="stepper">
                  <button
                    disabled={busy}
                    aria-label={`减少${i.name}`}
                    onClick={() =>
                      void run(() =>
                        updateItem({ ...i, quantity: i.quantity - 1 }),
                      )
                    }
                  >
                    <Minus size={13} />
                  </button>
                  <span>{i.quantity}</span>
                  <button
                    disabled={busy || i.quantity >= 99}
                    aria-label={`增加${i.name}`}
                    onClick={() =>
                      void run(() =>
                        updateItem({ ...i, quantity: i.quantity + 1 }),
                      )
                    }
                  >
                    <Plus size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="cart-summary">
            <span>商品小计</span>
            <strong>{money(subtotal)}</strong>
          </div>
          <p className="hint">配送、包装及优惠将在结算时核算</p>
          <button
            className="primary full"
            disabled={busy}
            onClick={() => {
              setCartOpen(false);
              setCouponId(null);
              setCheckout(true);
            }}
          >
            去结算 <ArrowRight size={17} />
          </button>
        </>
      )}
    </>
  );

  return (
    <>
      <header className="site-header">
        <div className="header-inner">
          <button
            className="brand"
            onClick={() => go("home")}
            aria-label="吃了吗首页"
          >
            <span className="brand-icon">
              <Utensils size={22} />
            </span>
            <span>
              吃了吗<span className="brand-dot">.</span>
            </span>
          </button>
          <span className="header-divider" />
          <button
            className="location"
            onClick={() =>
              user
                ? setNotice(
                    addresses.data?.[0]?.detail ?? "当前使用模拟配送地址",
                  )
                : setLogin(true)
            }
          >
            <MapPin size={17} />
            <span>春日里 · 模拟地址</span>
          </button>
          <nav>
            <button
              className={page === "home" ? "active" : ""}
              onClick={() => go("home")}
            >
              发现好饭
            </button>
            <button
              className={page === "chat" ? "active" : ""}
              onClick={() => go("chat")}
            >
              <MessageCircle size={17} />
              选餐助手
            </button>
            <button
              className={page === "orders" ? "active" : ""}
              onClick={() => go("orders")}
            >
              <Receipt size={17} />
              我的订单
            </button>
            <button
              className={page === "wallet" ? "active" : ""}
              onClick={() => go("wallet")}
            >
              <Wallet size={17} />
              钱包
            </button>
            <button
              className={page === "profile" ? "active" : ""}
              onClick={() => go("profile")}
            >
              <Leaf size={17} />
              我的偏好
            </button>
            {user?.role === "MERCHANT" && (
              <button
                className={page === "merchant" ? "active" : ""}
                onClick={() => go("merchant")}
              >
                <StoreIcon size={17} />
                商家工作台
              </button>
            )}
          </nav>
          <button
            className="cart-toggle icon-button"
            onClick={() => (user ? setCartOpen(true) : setLogin(true))}
            aria-label="打开购物车"
          >
            <ShoppingBag size={21} />
            {totalQuantity > 0 && <b>{totalQuantity}</b>}
          </button>
          {user ? (
            <div className="user-menu">
              <span className="avatar">{user.displayName.slice(-1)}</span>
              <span>{user.displayName}</span>
              <button
                className="icon-button"
                title="退出登录"
                aria-label="退出登录"
                onClick={() =>
                  void run(async () => {
                    await api("/auth/sessions/current", { method: "DELETE" });
                    qc.clear();
                    setPage("home");
                    setStoreId(null);
                    setNotice("已退出登录");
                  })
                }
              >
                <LogOut size={16} />
              </button>
            </div>
          ) : (
            <button className="login-button" onClick={() => setLogin(true)}>
              登录 / 开始点餐
            </button>
          )}
        </div>
      </header>
      <main className="main">
        {page === "profile" && user && (
          <ProfilePanel key={user.id} user={user} onOrder={setOrderId} />
        )}
        {page === "merchant" && user?.role === "MERCHANT" && (
          <Suspense
            fallback={
              <Empty icon={<LoaderCircle className="spin" />}>
                正在加载商家工作台
              </Empty>
            }
          >
            <MerchantPanel
              key={user.id}
              user={user}
              onStoreChanged={refresh}
              onNotice={setNotice}
            />
          </Suspense>
        )}
        {page === "chat" && user && (
          <ChatPanel
            key={user.id}
            user={user}
            addresses={addresses.data ?? []}
            onOrder={setOrderId}
            onChanged={refresh}
          />
        )}
        {recovery && user?.id === recovery.userId && (
          <div className="recovery-banner">
            <CircleAlert size={18} />
            <span>
              有一笔操作的结果尚未核实，请先查询。未查到时将用原请求键重试。
            </span>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const found = await recoverOperation<Order>(recovery);
                  setOrderId(found.id);
                  setRecovery(null);
                  await refresh();
                })
              }
            >
              查询并重试
            </button>
          </div>
        )}
        {page === "home" && (
          <>
            {!storeId ? (
              <section className="hero">
                <div className="hero-copy">
                  <div className="eyebrow">
                    <span />
                    把每一餐，过成小美好
                  </div>
                  <h1>
                    今天，也要<span>好好吃饭。</span>
                  </h1>
                  <p>
                    熟悉的味道，新鲜的心意。
                    <br />
                    从一顿热乎的好饭开始，照顾认真生活的你。
                  </p>
                  <form
                    className="search-box"
                    onSubmit={(e) => {
                      e.preventDefault();
                      setSearch(input.trim());
                    }}
                  >
                    <Search size={21} />
                    <input
                      aria-label="搜索餐品或口味"
                      placeholder="想吃点什么？搜餐品、口味…"
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                    />
                    <button type="submit" aria-label="搜索">
                      <ArrowRight size={20} />
                    </button>
                  </form>
                  <div className="hero-note">
                    <Leaf size={15} /> 新鲜好食材 <span>·</span>{" "}
                    清楚的每一笔费用
                  </div>
                </div>
                <div className="hero-art">
                  <span className="orbit orbit-one" />
                  <span className="orbit orbit-two" />
                  <FoodArt kind="rice" />
                  <span className="art-sticker">
                    <span>一顿好饭</span>
                    <b>刚刚好。</b>
                  </span>
                  <span className="art-caption">
                    A LITTLE TASTE OF EVERYDAY JOY
                  </span>
                </div>
              </section>
            ) : (
              <section className="store-heading">
                <button
                  className="back-button"
                  onClick={() => {
                    setStoreId(null);
                    setInput("");
                  }}
                >
                  <ChevronLeft size={18} />
                  全部店铺
                </button>
                <div className="store-title">
                  <div>
                    <span className="eyebrow">用心做一餐</span>
                    <h1>{selectedStore?.name ?? "店铺菜单"}</h1>
                    <p>{selectedStore?.description}</p>
                    <div className="store-meta">
                      <Clock size={15} />
                      {selectedStore?.etaMinutes} 分钟预计送达 · 模拟{" "}
                      <span>配送 {money(selectedStore?.deliveryFee ?? 0)}</span>
                    </div>
                  </div>
                  <FoodArt kind={selectedStore?.image} />
                </div>
              </section>
            )}
            <div className="catalog-layout">
              <section className="catalog">
                {!storeId && (
                  <>
                    <div className="section-heading">
                      <div>
                        <span className="eyebrow">FIND YOUR CRAVING</span>
                        <h2>跟着胃口走</h2>
                      </div>
                      <span className="muted">总有一味，合你心意</span>
                    </div>
                    <div className="categories">
                      {["全部", "家常菜", "轻食", "面食", "饮品"].map(
                        (c, i) => (
                          <button
                            key={c}
                            className={category === c ? "selected" : ""}
                            onClick={() => setCategory(c)}
                          >
                            <span>
                              {
                                [
                                  <Utensils size={20} />,
                                  <ShoppingBag size={20} />,
                                  <Leaf size={20} />,
                                  <Receipt size={20} />,
                                  <Clock size={20} />,
                                ][i]
                              }
                            </span>
                            {c}
                          </button>
                        ),
                      )}
                    </div>
                    {!search && (
                      <>
                        <div className="section-heading compact">
                          <h2>附近的好店</h2>
                          <span className="pill">
                            <MapPin size={13} /> 春日生活圈
                          </span>
                        </div>
                        <div className="store-grid">
                          {filteredStores.map((s) => (
                            <button
                              className="store-card"
                              key={s.id}
                              onClick={() => {
                                setStoreId(s.id);
                                setInput("");
                                setCategory("全部");
                                window.scrollTo({ top: 0, behavior: "smooth" });
                              }}
                            >
                              <div className="store-image">
                                <FoodArt kind={s.image} />
                                <span>{s.category}</span>
                              </div>
                              <div className="store-copy">
                                <h3>
                                  {s.name}
                                  <ArrowRight size={17} />
                                </h3>
                                <p>{s.description}</p>
                                <div>
                                  <span>
                                    <Clock size={13} /> {s.etaMinutes} 分钟
                                  </span>
                                  <span>
                                    配送 {money(s.deliveryFee)} ·{" "}
                                    {money(s.minSpend)} 起送
                                  </span>
                                </div>
                                <small className="offer">
                                  满 {money(s.discountThreshold)} 减{" "}
                                  {money(s.discountAmount)}
                                </small>
                              </div>
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </>
                )}
                <div className="section-heading dish-heading">
                  <div>
                    <span className="eyebrow">
                      {search ? "SEARCH RESULTS" : "A GOOD MEAL, A GOOD DAY"}
                    </span>
                    <h2>
                      {search
                        ? `「${search}」的搜索结果`
                        : storeId
                          ? "店铺菜单"
                          : "今日好饭"}
                    </h2>
                  </div>
                  <span className="muted">{products.length} 道餐品</span>
                </div>
                {storeId && (
                  <form
                    className="menu-search"
                    onSubmit={(e) => e.preventDefault()}
                  >
                    <Search size={17} />
                    <input
                      aria-label="搜索店铺内餐品"
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      placeholder="搜索这家店的餐品"
                    />
                  </form>
                )}
                {menu.isPending ? (
                  <div className="skeleton-grid">
                    {[1, 2, 3, 4].map((i) => (
                      <div className="skeleton" key={i} />
                    ))}
                  </div>
                ) : menu.isError || stores.isError ? (
                  <Empty
                    icon={<CircleAlert size={30} />}
                    action={
                      <button
                        className="secondary"
                        onClick={() => {
                          void menu.refetch();
                          void stores.refetch();
                        }}
                      >
                        重新连接
                      </button>
                    }
                  >
                    暂时无法加载菜单
                    <br />
                    <small>请确认应用服务与数据库已启动。</small>
                  </Empty>
                ) : products.length === 0 ? (
                  <Empty icon={<Search size={28} />}>
                    没有找到符合条件的餐品，换个口味试试。
                  </Empty>
                ) : (
                  <div className="food-grid">
                    {products.map((p, i) => (
                      <FoodCard
                        key={p.id}
                        product={p}
                        store={stores.data?.find((s) => s.id === p.storeId)}
                        index={i}
                        requestId={requestId}
                        onChoose={() => choose(p)}
                        track={track}
                      />
                    ))}
                  </div>
                )}
              </section>
              <aside className="cart-panel">
                <div className="aside-label">
                  <span className="eyebrow">YOUR LITTLE FEAST</span>
                  <h2>这一餐，吃点好。</h2>
                </div>
                {user ? (
                  cartContent
                ) : (
                  <Empty
                    icon={<ShoppingBag size={28} />}
                    action={
                      <button
                        className="primary"
                        onClick={() => setLogin(true)}
                      >
                        登录开始点餐
                      </button>
                    }
                  >
                    好饭正在等你
                    <br />
                    <small>登录后即可加购与模拟支付。</small>
                  </Empty>
                )}
                <div className="care-note">
                  <Leaf size={20} />
                  <p>
                    一餐一饭，认真对待。
                    <small>菜品与配送为模拟数据，钱包仅用于项目内演示。</small>
                  </p>
                </div>
              </aside>
            </div>
          </>
        )}
        {page === "orders" && (
          <section className="account-page">
            <span className="eyebrow">YOUR ORDERS</span>
            <h1>每一餐，都有记录。</h1>
            <p className="muted">查看订单进度、付款与餐品明细</p>
            {orderList.isPending ? (
              <Empty icon={<LoaderCircle className="spin" />}>
                正在读取订单
              </Empty>
            ) : orderList.isError ? (
              <Empty
                icon={<CircleAlert />}
                action={
                  <button
                    className="secondary"
                    onClick={() => void orderList.refetch()}
                  >
                    重试
                  </button>
                }
              >
                订单暂时无法加载
              </Empty>
            ) : orderList.data?.length === 0 ? (
              <Empty
                icon={<Receipt size={30} />}
                action={
                  <button className="primary" onClick={() => go("home")}>
                    去发现好饭 <ArrowRight size={16} />
                  </button>
                }
              >
                还没有订单，今天想吃什么？
              </Empty>
            ) : (
              <div className="order-list">
                {orderList.data?.map((o) => (
                  <button
                    className="order-row"
                    key={o.id}
                    onClick={() => setOrderId(o.id)}
                  >
                    <div className="order-art">
                      <FoodArt kind={o.snapshot.items[0]?.image} />
                    </div>
                    <div>
                      <h3>{o.snapshot.storeName}</h3>
                      <p>
                        {o.snapshot.items
                          .map((i) => `${i.name} ×${i.quantity}`)
                          .join("、")}
                      </p>
                      <small>{timestamp(o.createdAt)}</small>
                    </div>
                    <div className="order-row-right">
                      <span
                        className={`status ${o.paymentState === "PAID" ? "green" : ""}`}
                      >
                        {
                          statusText[
                            o.paymentState === "PAID"
                              ? o.fulfillmentState
                              : o.paymentState
                          ]
                        }
                      </span>
                      <b>{money(o.total)}</b>
                    </div>
                    <ArrowRight size={17} />
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
        {page === "wallet" && (
          <section className="account-page">
            <span className="eyebrow">YOUR WALLET</span>
            <h1>每一笔，都清清楚楚。</h1>
            <div className="wallet-card">
              <div>
                <span>模拟钱包余额</span>
                <h2>{wallet.data ? money(wallet.data.balance) : "暂未获取"}</h2>
                <small>项目内模拟余额 · 无真实充值或提现</small>
              </div>
              <Wallet size={70} strokeWidth={1} />
            </div>
            <div className="section-heading">
              <h2>收支明细</h2>
              <span className="muted">初始演示余额 {money(50000)}</span>
            </div>
            <div className="ledger-list">
              {ledger.isError ? (
                <Empty icon={<CircleAlert />}>
                  流水暂时无法加载，请稍后重试
                </Empty>
              ) : (
                ledger.data?.map((l) => (
                  <div className="ledger-row" key={l.id}>
                    <span className="ledger-icon">
                      {l.type === "REFUND" ? (
                        <ArrowRight size={20} />
                      ) : l.type === "OPENING" ? (
                        <Wallet size={20} />
                      ) : (
                        <ShoppingBag size={20} />
                      )}
                    </span>
                    <div>
                      <strong>
                        {l.type === "PAYMENT"
                          ? "订单付款"
                          : l.type === "REFUND"
                            ? "订单退款"
                            : "演示钱包开户"}
                      </strong>
                      <small>{timestamp(l.createdAt)}</small>
                    </div>
                    <div className={l.amount > 0 ? "positive" : ""}>
                      <strong>
                        {l.amount > 0 ? "+" : "−"}
                        {money(Math.abs(l.amount))}
                      </strong>
                      <small>余额 {money(l.balanceAfter)}</small>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}
      </main>
      <footer className="site-footer">
        <span className="footer-brand">吃了吗.</span>
        <p>好好吃饭，好好生活。</p>
        <span>本地演示项目 · 模拟餐品与履约</span>
      </footer>
      {user &&
        cart.items.length > 0 &&
        !cartOpen &&
        !checkout &&
        !product &&
        !orderId &&
        page === "home" && (
          <button className="mobile-cart" onClick={() => setCartOpen(true)}>
            <span>
              <ShoppingBag size={21} />
              <b>{totalQuantity}</b>
            </span>
            <strong>{money(subtotal)}</strong>
            <span>
              查看购物车 <ArrowRight size={17} />
            </span>
          </button>
        )}
      {notice && (
        <div className="toast" role="status">
          <CircleAlert size={18} />
          <span>{notice}</span>
          <button onClick={() => setNotice("")} aria-label="关闭提示">
            <X size={16} />
          </button>
        </div>
      )}
      {login && (
        <Dialog title="欢迎来，好好吃饭。" onClose={closeLogin}>
          <p className="muted login-intro">登录演示账号，开始今天的一餐。</p>
          <form
            className="login-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const value = await api<User>("/auth/sessions", {
                  method: "POST",
                  body: JSON.stringify({ username, password }),
                });
                qc.setQueryData(["me"], value);
                setLogin(false);
                if (value.role === "MERCHANT") {
                  setPage("merchant");
                  setStoreId(null);
                }
                await qc.invalidateQueries();
              });
            }}
          >
            <label>
              账号
              <input
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                maxLength={64}
              />
            </label>
            <label>
              密码
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                maxLength={100}
              />
            </label>
            <button className="primary full" disabled={busy}>
              {busy ? (
                <LoaderCircle className="spin" size={18} />
              ) : (
                <>
                  开始点餐 <ArrowRight size={17} />
                </>
              )}
            </button>
          </form>
          <p className="demo-account">
            演示账号 demo / demo2
            <br />
            默认密码 chilema123 · 每个账号独立拥有模拟钱包
          </p>
          <div className="demo-merchant-quick">
            <span>商家演示：</span>
            <button
              type="button"
              onClick={() => {
                setUsername("merchant1");
                setPassword("chilema123");
              }}
            >
              merchant1（一碗好饭）
            </button>
            <button
              type="button"
              onClick={() => {
                setUsername("merchant2");
                setPassword("chilema123");
              }}
            >
              merchant2（青禾轻食）
            </button>
          </div>
        </Dialog>
      )}
      {product && (
        <Dialog title="选一份喜欢的" onClose={closeProduct}>
          <div className="product-detail">
            <FoodArt kind={product.image} />
            <h2>{product.name}</h2>
            <p>{product.description}</p>
            <div className="tags">
              {product.tags.map((t) => (
                <span key={t}>{t}</span>
              ))}
            </div>
            <label className="field-label">选择规格</label>
            <div className="sku-list">
              {product.skus.map((s) => (
                <button
                  key={s.id}
                  disabled={s.available === 0}
                  className={skuId === s.id ? "selected" : ""}
                  onClick={() => setSkuId(s.id)}
                >
                  <span>
                    {s.name}
                    {s.available === 0 ? " · 售罄" : ""}
                  </span>
                  <b>{money(s.price)}</b>
                </button>
              ))}
            </div>
            <label className="field-label" htmlFor="dish-note">
              餐品备注
            </label>
            <textarea
              id="dish-note"
              placeholder="例如：酱汁分装（以菜品可提供内容为准）"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={160}
            />
            <div className="product-actions">
              <div className="stepper">
                <button
                  onClick={() => setQuantity(Math.max(1, quantity - 1))}
                  aria-label="减少份数"
                >
                  <Minus size={16} />
                </button>
                <span>{quantity}</span>
                <button
                  onClick={() => setQuantity(Math.min(99, quantity + 1))}
                  aria-label="增加份数"
                >
                  <Plus size={16} />
                </button>
              </div>
              <button
                className="primary"
                disabled={
                  busy ||
                  !product.skus.some((s) => s.id === skuId && s.available > 0)
                }
                onClick={() =>
                  void run(async () => {
                    const different =
                      cart.storeId !== null && cart.storeId !== product.storeId;
                    let replace = false;
                    if (different)
                      replace = window.confirm(
                        "购物车已有其他店铺餐品。是否清空并切换到这家店？",
                      );
                    if (different && !replace) return;
                    const existing = replace
                      ? 0
                      : (cart.items.find((i) => i.skuId === skuId)?.quantity ??
                        0);
                    await updateItem(
                      { skuId, quantity: existing + quantity, note },
                      replace,
                    );
                    setProduct(null);
                    setNotice("已加入购物车");
                  })
                }
              >
                加入购物车 <Plus size={17} />
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {cartOpen && (
        <Dialog title="我的购物车" onClose={closeCart}>
          {cartContent}
        </Dialog>
      )}
      {checkout && (
        <Dialog title="确认这一餐" onClose={closeCheckout} wide>
          <div className="checkout-layout">
            <div>
              <label className="field-label" htmlFor="address">
                送到这里
              </label>
              <select
                id="address"
                value={resolvedAddress}
                onChange={(e) => setAddressId(Number(e.target.value))}
              >
                {addresses.data?.map((a) => (
                  <option value={a.id} key={a.id}>
                    {a.recipient} · {a.detail}
                  </option>
                ))}
              </select>
              <h3 className="checkout-store">{cartStore?.name}</h3>
              {cart.items.map((i) => (
                <div className="checkout-line" key={i.skuId}>
                  <span>
                    {i.name}
                    <small>
                      {i.skuName} × {i.quantity}
                      {i.note ? ` · ${i.note}` : ""}
                    </small>
                  </span>
                  <b>{money(i.price * i.quantity)}</b>
                </div>
              ))}
              <label className="field-label" htmlFor="coupon">
                优惠券
              </label>
              <select
                id="coupon"
                value={couponId ?? ""}
                onChange={(e) =>
                  setCouponId(e.target.value ? Number(e.target.value) : null)
                }
              >
                <option value="">不使用优惠券</option>
                {coupons.data
                  ?.filter(
                    (c) =>
                      c.storeId === cart.storeId && c.state === "AVAILABLE",
                  )
                  .map((c) => (
                    <option
                      key={c.id}
                      value={c.userCouponId!}
                      disabled={subtotal < c.threshold}
                    >
                      {c.name} · 满 {money(c.threshold)} 减 {money(c.discount)}
                    </option>
                  ))}
              </select>
              <div className="claim-coupons">
                {coupons.data
                  ?.filter(
                    (c) =>
                      c.storeId === cart.storeId && c.state === "UNCLAIMED",
                  )
                  .map((c) => (
                    <button
                      className="coupon-ticket"
                      key={c.id}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const list = await api<Coupon[]>(
                            `/coupons/${c.id}/claims`,
                            { method: "POST" },
                          );
                          qc.setQueryData(["coupons", user?.id], list);
                          setNotice("优惠券已领取，可在上方选择使用");
                        })
                      }
                    >
                      <span>
                        领券 · 满 {money(c.threshold)} 减 {money(c.discount)}
                      </span>
                      <Plus size={15} />
                    </button>
                  ))}
              </div>
            </div>
            <aside className="checkout-summary">
              <span className="eyebrow">YOUR ORDER</span>
              <h3>费用明细</h3>
              {quoting ? (
                <Empty icon={<LoaderCircle className="spin" />}>
                  正在核算费用
                </Empty>
              ) : quote ? (
                <>
                  <Fees snapshot={quote.snapshot} />
                  <p className="eta-line">
                    <Clock size={15} />
                    预计 {quote.snapshot.etaMinutes} 分钟送达 · 模拟
                  </p>
                  <p className="hint">
                    报价有效期至 {timestamp(quote.expiresAt)}
                    ；提交时将重新核验。
                  </p>
                  <button
                    className="primary full"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        if (!user) return;
                        const result = await transaction<Order>(
                          user.id,
                          "PLACE_ORDER",
                          "/orders",
                          quote.quoteId,
                          {
                            quoteId: quote.quoteId,
                            cartVersion: quote.cartVersion,
                          },
                        );
                        setCheckout(false);
                        setOrderId(result.id);
                        qc.setQueryData(["order", user?.id, result.id], result);
                        await refresh();
                      })
                    }
                  >
                    提交订单 <ArrowRight size={17} />
                  </button>
                  <p className="hint center">
                    提交后保留 15 分钟，由你决定支付
                  </p>
                </>
              ) : (
                <div className="quote-error">
                  <CircleAlert size={22} />
                  <p>{quoteError || "请选择收货地址"}</p>
                  <button
                    className="secondary"
                    onClick={() => {
                      setCheckout(false);
                      setNotice("请检查购物车后重新结算");
                    }}
                  >
                    返回调整
                  </button>
                </div>
              )}
            </aside>
          </div>
        </Dialog>
      )}
      {orderId && (
        <Dialog title="订单详情" onClose={closeOrder} wide>
          {orderQuery.isError ? (
            <Empty
              icon={<CircleAlert />}
              action={
                <button
                  className="secondary"
                  onClick={() => void orderQuery.refetch()}
                >
                  查询状态
                </button>
              }
            >
              订单状态暂时无法查询
            </Empty>
          ) : !order ? (
            <Empty icon={<LoaderCircle className="spin" />}>正在核实订单</Empty>
          ) : (
            <div className="checkout-layout">
              <div>
                <span
                  className={`status ${order.paymentState === "PAID" ? "green" : ""}`}
                >
                  {
                    statusText[
                      order.paymentState === "PAID"
                        ? order.fulfillmentState
                        : order.paymentState
                    ]
                  }
                </span>
                <h2 className="order-store-title">
                  {order.snapshot.storeName}
                </h2>
                <p className="hint order-number">订单号 {order.id}</p>
                <div className="address-summary">
                  <MapPin size={18} />
                  <div>
                    <b>{order.snapshot.address.recipient}</b>
                    <p>{order.snapshot.address.detail}</p>
                  </div>
                </div>
                {order.snapshot.items.map((i) => (
                  <div className="checkout-line" key={i.skuId}>
                    <span>
                      {i.name}
                      <small>
                        {i.skuName} ×{i.quantity}
                      </small>
                    </span>
                    <b>{money(i.price * i.quantity)}</b>
                  </div>
                ))}
                <h3 className="timeline-title">这一餐的进度</h3>
                <div className="timeline">
                  {order.history.map((h, i) => (
                    <div key={i}>
                      <span>
                        {i === order.history.length - 1 ? (
                          <Check size={12} />
                        ) : null}
                      </span>
                      <p>
                        {h.description}
                        <small>{timestamp(h.at)}</small>
                      </p>
                    </div>
                  ))}
                </div>
              </div>
              <aside className="checkout-summary">
                <h3>订单费用</h3>
                <Fees snapshot={order.snapshot} />
                {order.paymentState === "PENDING" && (
                  <>
                    <div className="payment-time">
                      <Clock size={15} />
                      <Countdown until={order.expiresAt} />
                    </div>
                    <p className="wallet-note">
                      <Wallet size={16} />
                      模拟余额{" "}
                      {wallet.data ? money(wallet.data.balance) : "暂未获取"}
                    </p>
                    <button
                      className="primary full"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          if (!user) return;
                          const result = await transaction<Order>(
                            user.id,
                            "PAY_ORDER",
                            `/orders/${order.id}/payments`,
                            order.id,
                          );
                          qc.setQueryData(
                            ["order", user?.id, order.id],
                            result,
                          );
                          await refresh();
                          setNotice("模拟钱包付款成功");
                        })
                      }
                    >
                      钱包支付 {money(order.total)}
                    </button>
                  </>
                )}
                {(order.paymentState === "PENDING" ||
                  (order.paymentState === "PAID" &&
                    order.fulfillmentState === "NOT_STARTED")) && (
                  <button
                    className="secondary full cancel-order"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        if (!user) return;
                        const result = await transaction<Order>(
                          user.id,
                          "CANCEL_ORDER",
                          `/orders/${order.id}/cancellations`,
                          order.id,
                        );
                        qc.setQueryData(["order", user?.id, order.id], result);
                        await refresh();
                        setNotice(
                          result.paymentState === "REFUNDED"
                            ? "已取消，款项退回模拟钱包"
                            : "订单已取消",
                        );
                      })
                    }
                  >
                    {order.paymentState === "PAID"
                      ? "取消订单并退款"
                      : "取消订单"}
                  </button>
                )}
                {order.paymentState === "PAID" && (
                  <div className="paid-note">
                    <Check size={19} />
                    <p>
                      已通过模拟钱包支付
                      <small>
                        <Truck size={14} />
                        {stores.data?.find((s) => s.id === order.storeId)
                          ?.fulfillmentMode === "MERCHANT"
                          ? "由商家接单备餐，模拟骑手配送"
                          : "履约进度由模拟事件推动"}
                      </small>
                    </p>
                  </div>
                )}
                {order.paymentState === "REFUNDED" && (
                  <p className="hint">款项已退回模拟钱包，可在收支明细查看。</p>
                )}
              </aside>
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}
