import { NavLink, Outlet, useNavigate } from "react-router";
import {
  ClipboardList,
  LayoutDashboard,
  Package,
  Settings,
  Utensils,
} from "lucide-react";
import { PortalSwitcher } from "@/components/common/PortalSwitcher";
import { AccountMenu } from "@/components/common/AccountMenu";
import { rememberPortal } from "@/features/auth/portal";
import { useShop } from "@/features/cart/ShopContext";

const NAV_ITEMS = [
  ["overview", "经营主页", LayoutDashboard],
  ["orders", "订单看板", ClipboardList],
  ["catalog", "招牌菜单", Package],
  ["settings", "店铺装修", Settings],
] as const;

export default function MerchantLayout() {
  const s = useShop();
  const navigate = useNavigate();

  return (
    <div className="portal-shell is-merchant">
      <header className="portal-header is-merchant">
        <div className="portal-header-inner">
          <div className="portal-header-left">
            <button
              type="button"
              className="wordmark"
              aria-label="吃了吗商家主页"
              onClick={() => {
                if (s.user) rememberPortal(s.user.id, "merchant");
                navigate("/merchant/overview");
              }}
            >
              <b>
                <Utensils size={20} />
              </b>
              <span>吃了吗</span>
            </button>
            <PortalSwitcher current="merchant" />
          </div>
          <nav className="portal-nav" aria-label="商家主导航">
            {NAV_ITEMS.map(([path, label, Icon]) => (
              <NavLink key={path} to={"/merchant/" + path}>
                <Icon size={16} />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
          <div className="portal-header-right">
            <AccountMenu />
          </div>
        </div>
      </header>
      <main className="portal-main">
        <Outlet />
      </main>
      <nav className="bottom-tabs" aria-label="商家移动导航">
        {NAV_ITEMS.map(([path, label, Icon]) => (
          <NavLink key={path} to={"/merchant/" + path}>
            <Icon size={20} />
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
