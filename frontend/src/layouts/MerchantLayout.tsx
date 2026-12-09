import { NavLink, Outlet, Link } from "react-router";
import { Store, Receipt, BookOpen, Settings } from "lucide-react";
export default function MerchantLayout() {
  return (
    <div className="console-layout">
      <aside className="console-sidebar">
        <h2>
          <Store /> 商家经营中心
        </h2>
        <nav>
          {(
            [
              ["orders", "订单处理", Receipt],
              ["catalog", "菜单与库存", BookOpen],
              ["settings", "店铺设置", Settings],
            ] as const
          ).map(([path, label, Icon]) => (
            <NavLink key={path} to={"/merchant/" + path}>
              <Icon size={17} />
              {label}
            </NavLink>
          ))}
        </nav>
        <Link to="/">返回点餐商城 ↗</Link>
      </aside>
      <main className="console-main">
        <Outlet />
      </main>
    </div>
  );
}
