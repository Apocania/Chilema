import { useLocation, useSearchParams, Link } from "react-router";
import * as Tabs from "@radix-ui/react-tabs";
import { useShop } from "@/features/cart/ShopContext";
import { AddressBook } from "@/features/address/AddressBook";
import { WalletSection } from "@/features/profile/WalletSection";
import ProfilePanel from "@/features/profile/TasteProfileSection";
import { money } from "@/lib/api";
const tabs = {
  wallet: "我的钱包",
  preferences: "我的偏好",
  addresses: "收货地址",
  coupons: "我的卡券",
};
export default function AccountPage() {
  const s = useShop(),
    { pathname } = useLocation(),
    [params] = useSearchParams(),
    key =
      pathname === "/wallet"
        ? "wallet"
        : pathname === "/profile"
          ? "preferences"
          : (params.get("tab") ?? "wallet"),
    tab = key in tabs ? key : "wallet";
  return (
    <section className="account-page">
      <h1>个人中心</h1>
      <Tabs.Root
        value={tab}
        onValueChange={(v) => s.navigate("/account?tab=" + v)}
      >
        <Tabs.List className="chip-row" aria-label="个人中心">
          {Object.entries(tabs).map(([v, label]) => (
            <Tabs.Trigger key={v} value={v}>
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="wallet">
          <WalletSection />
        </Tabs.Content>
        <Tabs.Content value="preferences">
          <ProfilePanel
            user={s.user!}
            onOrder={(id) => s.navigate("/orders/" + id)}
          />
        </Tabs.Content>
        <Tabs.Content value="addresses">
          <AddressBook />
        </Tabs.Content>
        <Tabs.Content value="coupons">
          {[
            ["AVAILABLE", "可用券"],
            ["UNCLAIMED", "可领新券"],
            ["USED", "已使用"],
          ].map(([state, title]) => (
            <section className="surface coupon-group" key={state}>
              <h2>{title}</h2>
              {!s.coupons.some((c) => c.state === state) && (
                <small>暂无{title}</small>
              )}
              {s.coupons
                .filter((c) => c.state === state)
                .map((c) => (
                  <div key={c.id} className="row-between">
                    <b>
                      {c.name} · {money(c.discount)}
                    </b>
                    {state === "UNCLAIMED" ? (
                      <button
                        className="secondary"
                        disabled={s.busy}
                        onClick={() => void s.run(() => s.claim(c))}
                      >
                        领取
                      </button>
                    ) : state === "AVAILABLE" ? (
                      <Link to={"/store/" + c.storeId}>去点餐 ↗</Link>
                    ) : (
                      <small>已使用</small>
                    )}
                  </div>
                ))}
            </section>
          ))}
        </Tabs.Content>
      </Tabs.Root>
    </section>
  );
}
