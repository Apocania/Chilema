import * as Menu from "@radix-ui/react-dropdown-menu";
import {
  Bike,
  Check,
  ChevronDown,
  Store,
  Utensils,
  ArrowRight,
} from "lucide-react";
import { useShop } from "@/features/cart/ShopContext";
import {
  portalHome,
  rememberPortal,
  type Portal,
} from "@/features/auth/portal";

const PORTAL_META: Record<
  Portal,
  {
    label: string;
    short: string;
    desc: string;
    Icon: typeof Utensils;
  }
> = {
  consumer: {
    label: "点餐商城",
    short: "食客主页",
    desc: "逛附近好店、领券下单与 AI 帮选",
    Icon: Utensils,
  },
  merchant: {
    label: "商家主页",
    short: "商家主页",
    desc: "经营概览、实时接单与招牌菜单",
    Icon: Store,
  },
  rider: {
    label: "骑手主页",
    short: "骑手主页",
    desc: "一键开工抢单、路线指引与战绩",
    Icon: Bike,
  },
};

export function PortalSwitcher({ current }: { current: Portal }) {
  const s = useShop();
  const user = s.user;
  if (!user) return null;
  const active = PORTAL_META[current];
  const ActiveIcon = active.Icon;

  function switchTo(target: Portal) {
    if (!user) return;
    if (target === "merchant" && user.role !== "MERCHANT") {
      s.openSheet("onboard");
      return;
    }
    if (target === "rider" && !user.canDeliver) {
      s.navigate("/rider");
      return;
    }
    rememberPortal(user.id, target);
    s.navigate(portalHome(target));
  }

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label="切换身份空间"
        className={`portal-switcher is-${current}`}
      >
        <ActiveIcon size={15} />
        <span>{active.label}</span>
        <ChevronDown size={13} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={8} className="portal-menu">
          <div className="portal-menu-head">切换身份空间</div>
          {(["consumer", "merchant", "rider"] as const).map((id) => {
            const meta = PORTAL_META[id];
            const Icon = meta.Icon;
            const owned =
              id === "consumer" ||
              (id === "merchant" && user.role === "MERCHANT") ||
              (id === "rider" && !!user.canDeliver);
            const selected = id === current;
            return (
              <Menu.Item
                key={id}
                className={`portal-option ${selected ? "selected" : ""}`}
                onSelect={() => switchTo(id)}
              >
                <span className={`portal-option-icon is-${id}`}>
                  <Icon size={16} />
                </span>
                <span className="portal-option-copy">
                  <strong>{meta.label}</strong>
                  <small>
                    {owned
                      ? meta.desc
                      : id === "merchant"
                        ? "未开通 · 点击快速免费开店"
                        : "未开通 · 点击开通骑手资格"}
                  </small>
                </span>
                {selected ? (
                  <Check size={15} className="portal-check" />
                ) : !owned ? (
                  <ArrowRight size={14} className="portal-arrow" />
                ) : null}
              </Menu.Item>
            );
          })}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
