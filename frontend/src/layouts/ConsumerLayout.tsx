import { Tooltip } from "@/components/ui/primitives";
import { lazy, Suspense, useEffect } from "react";
import { Outlet, NavLink, useLocation } from "react-router";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { motion } from "motion/react";
import {
  Utensils,
  MapPin,
  ChevronDown,
  Search,
  Sparkles,
  ShoppingBag,
  Receipt,
  UserRound,
  House,
} from "lucide-react";
import { useShop } from "@/features/cart/ShopContext";
import { promoText } from "@/features/cart/PromoProgressBar";
import { CartPanel } from "@/features/cart/CartPanel";
import { AddressBook } from "@/features/address/AddressBook";
const CommandSearchModal = lazy(() =>
  import("@/features/search/CommandSearchModal").then((m) => ({
    default: m.CommandSearchModal,
  })),
);
const SkuDrawer = lazy(() =>
  import("@/features/catalog/SkuDrawer").then((m) => ({
    default: m.SkuDrawer,
  })),
);
const AssistantDrawer = lazy(() =>
  import("@/features/assistant/AssistantDrawer").then((m) => ({
    default: m.AssistantDrawer,
  })),
);
import { AssistantSessionProvider } from "@/features/assistant/useAssistantSession";
import { Overlay, Confirmation } from "@/components/ui/Overlay";
import { money } from "@/lib/api";
import MerchantOnboarding from "@/features/auth/MerchantOnboardingDialog";
function AccountMenu() {
  const s = useShop(),
    u = s.user!;
  const item = (text: string, go: () => void) => (
    <Menu.Item onSelect={go}>{text}</Menu.Item>
  );
  return (
    <Menu.Root>
      <Menu.Trigger aria-label="账户菜单" className="avatar-menu">
        <b>{u.displayName?.slice(0, 1) || "我"}</b>
        <span>{u.displayName}</span>
        <ChevronDown size={14} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={8} className="menu-pop">
          {item(
            "模拟钱包 " + (s.wallet.data ? money(s.wallet.data.balance) : ""),
            () => s.navigate("/wallet"),
          )}
          {item("我的偏好", () => s.navigate("/profile"))}
          {item("收货地址管理", () => s.navigate("/account?tab=addresses"))}
          {item("我的卡券", () => s.navigate("/account?tab=coupons"))}
          <Menu.Separator />
          {u.role === "MERCHANT"
            ? item("商家工作台", () => s.navigate("/merchant/orders"))
            : item("我要开店", () => s.openSheet("onboard"))}
          {item(u.canDeliver ? "骑手工作台" : "开通骑手", () =>
            s.navigate("/rider"),
          )}
          {item("退出登录", () => void s.auth.logout())}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
function Shell() {
  const s = useShop(),
    { pathname } = useLocation(),
    cartBar =
      s.quantity > 0 && (pathname === "/" || pathname.startsWith("/store/"));
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  useEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        s.setSheet("search");
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [s.setSheet]);
  const bestCoupon = Math.max(
    0,
    ...s.coupons
      .filter(
        (c) =>
          c.storeId === s.cart.storeId &&
          c.state === "AVAILABLE" &&
          c.threshold <= s.subtotal,
      )
      .map((c) => c.discount),
  );
  const estimate =
    s.subtotal +
    (s.cartStore?.packagingFee ?? 0) * s.quantity +
    (s.cartStore?.deliveryFee ?? 0) -
    (s.cartStore && s.subtotal >= s.cartStore.discountThreshold
      ? s.cartStore.discountAmount
      : 0) -
    Math.min(
      Math.max(
        0,
        s.subtotal -
          (s.cartStore && s.subtotal >= s.cartStore.discountThreshold
            ? s.cartStore.discountAmount
            : 0),
      ),
      bestCoupon,
    );
  return (
    <>
      <header className="consumer-header">
        <div>
          <button
            className="wordmark"
            aria-label="吃了吗首页"
            onClick={() => s.navigate("/")}
          >
            <b>
              <Utensils size={22} />
            </b>
            <span>吃了吗</span>
          </button>
          <button
            className="address-pill"
            onClick={() => s.openSheet("address")}
          >
            <MapPin size={16} />
            <span>
              {s.address
                ? s.address.label + " · " + s.address.detail
                : "选择收货地址"}
            </span>
            <ChevronDown size={13} />
          </button>
          <Tooltip label="搜索门店和菜品 · Ctrl K">
            <button
              className="search-pill"
              aria-label="搜索门店和菜品"
              onClick={() => s.openSheet("search")}
            >
              <Search size={16} />
              <span>搜索门店、菜名或口味</span>
              <kbd>Ctrl K</kbd>
            </button>
          </Tooltip>
          <button
            className="ai-trigger"
            aria-label="选餐助手"
            onClick={() => {
              if (pathname !== "/assistant") s.assistant();
            }}
          >
            <Sparkles size={16} />
            <span>AI 帮我选</span>
          </button>
          <button
            className="orders-trigger"
            aria-label="我的订单"
            onClick={() => s.navigate("/orders")}
          >
            <Receipt size={18} />
            <span>我的订单</span>
            {s.orders.data?.some(
              (o) =>
                o.paymentState === "PENDING" ||
                (o.paymentState === "PAID" &&
                  o.fulfillmentState !== "COMPLETED"),
            ) && <i />}
          </button>
          <button
            className="cart-trigger"
            aria-label="打开购物车"
            onClick={() => s.openSheet("cart")}
          >
            <ShoppingBag size={20} />
            {s.quantity > 0 && (
              <motion.b
                key={s.quantity}
                initial={{ scale: 0.8 }}
                animate={{ scale: 1 }}
              >
                {s.quantity}
              </motion.b>
            )}
          </button>
          {s.user ? (
            <AccountMenu />
          ) : (
            <button
              className="primary login-trigger"
              aria-label="登录 / 开始点餐"
              onClick={() => s.openSheet("auth")}
            >
              登录<span> / 开始点餐</span>
            </button>
          )}
        </div>
      </header>
      <main className={"consumer-main " + (cartBar ? "with-cart" : "")}>
        <Outlet />
      </main>
      <nav className="bottom-tabs" aria-label="移动导航">
        {(
          [
            ["/", "外卖", House],
            ["/assistant", "AI 选餐", Sparkles],
            ["/orders", "订单", Receipt],
            ["/account", "我的", UserRound],
          ] as const
        ).map(([url, label, Icon]) => (
          <NavLink end={url === "/"} key={url} to={url}>
            <Icon size={20} />
            {label}
          </NavLink>
        ))}
      </nav>
      {cartBar && (
        <div className="mobile-cart">
          <button
            aria-label={"查看购物车 " + s.quantity + " 件"}
            onClick={() => s.openSheet("cart")}
          >
            <ShoppingBag size={22} />
            <span>
              {s.quantity} 件 · 预估 {money(estimate)}
              <small>{promoText(s.subtotal, s.cartStore)}</small>
            </span>
          </button>
          <button
            className="primary"
            disabled={s.subtotal < (s.cartStore?.minSpend ?? 0)}
            onClick={() => s.navigate("/checkout")}
          >
            去结算
          </button>
        </div>
      )}
      <Suspense fallback={null}>
        {s.sheet === "address" && (
          <Overlay title="选择收货地址" side close={() => s.setSheet(null)}>
            <AddressBook selector />
          </Overlay>
        )}
        {s.sheet === "cart" && (
          <Overlay title="我的购物车" side close={() => s.setSheet(null)}>
            <CartPanel inSheet />
          </Overlay>
        )}
        {s.sheet === "search" && <CommandSearchModal />}
        {s.sheet === "assistant" && s.user && <AssistantDrawer />}
        {s.sheet === "onboard" && s.user && (
          <MerchantOnboarding
            onClose={() => s.setSheet(null)}
            onComplete={(user, msg) => {
              s.auth.complete(user, msg);
              s.navigate("/merchant/catalog");
            }}
          />
        )}
        {s.product && <SkuDrawer key={s.product.id} product={s.product} />}
      </Suspense>
      {s.switchRequest && (
        <Confirmation
          title="切换门店购物车"
          message={
            "当前购物车有「" +
            s.cartStore?.name +
            "」的 " +
            s.quantity +
            " 件餐品，是否清空并加入「" +
            s.switchRequest.target +
            "」？"
          }
          accept="清空并加入"
          close={() => s.setSwitchRequest(null)}
          confirm={() => {
            const perform = s.switchRequest!.perform;
            s.setSwitchRequest(null);
            void s.run(perform);
          }}
        />
      )}
    </>
  );
}
export default function ConsumerLayout() {
  const s = useShop();
  return s.user ? (
    <AssistantSessionProvider>
      <Shell />
    </AssistantSessionProvider>
  ) : (
    <Shell />
  );
}
