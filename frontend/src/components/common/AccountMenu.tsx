import * as Menu from "@radix-ui/react-dropdown-menu";
import { ChevronDown } from "lucide-react";
import { useShop } from "@/features/cart/ShopContext";
import { money } from "@/lib/api";
import { rememberPortal } from "@/features/auth/portal";

export function AccountMenu() {
  const s = useShop();
  const u = s.user;
  if (!u) return null;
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
            () => {
              rememberPortal(u.id, "consumer");
              s.navigate("/wallet");
            },
          )}
          {item("我的偏好", () => {
            rememberPortal(u.id, "consumer");
            s.navigate("/profile");
          })}
          {item("收货地址管理", () => {
            rememberPortal(u.id, "consumer");
            s.navigate("/account?tab=addresses");
          })}
          {item("我的卡券", () => {
            rememberPortal(u.id, "consumer");
            s.navigate("/account?tab=coupons");
          })}
          <Menu.Separator />
          {item("点餐商城", () => {
            rememberPortal(u.id, "consumer");
            s.navigate("/");
          })}
          {u.role === "MERCHANT"
            ? item("商家工作台", () => {
                rememberPortal(u.id, "merchant");
                s.navigate("/merchant/overview");
              })
            : item("我要开店", () => s.openSheet("onboard"))}
          {item(u.canDeliver ? "骑手工作台" : "开通骑手", () => {
            if (u.canDeliver) rememberPortal(u.id, "rider");
            s.navigate("/rider");
          })}
          <Menu.Separator />
          {item("退出登录", () => void s.auth.logout())}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
