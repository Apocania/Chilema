import { Outlet, useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Utensils } from "lucide-react";
import { useShop } from "@/features/cart/ShopContext";
import { PortalSwitcher } from "@/components/common/PortalSwitcher";
import { AccountMenu } from "@/components/common/AccountMenu";
import { rememberPortal } from "@/features/auth/portal";
import type { RiderProfile } from "@/features/rider/types";
import { api } from "@/lib/api";

export default function RiderLayout() {
  const { user } = useShop();
  const navigate = useNavigate();
  const profile = useQuery({
    queryKey: ["rider", user?.id, "profile"],
    queryFn: ({ signal }) => api<RiderProfile>("/rider/me", { signal }),
    enabled: !!user?.canDeliver,
    refetchInterval: 10000,
    refetchOnWindowFocus: "always",
  });

  const online = !!profile.data?.acceptingTasks;

  return (
    <div className="portal-shell is-rider rider-layout">
      <header className="portal-header is-rider">
        <div className="portal-header-inner">
          <div className="portal-header-left">
            <button
              type="button"
              className="wordmark"
              aria-label="吃了吗骑手主页"
              onClick={() => {
                if (user) rememberPortal(user.id, "rider");
                navigate("/rider");
              }}
            >
              <b>
                <Utensils size={20} />
              </b>
              <span>吃了吗</span>
            </button>
            <PortalSwitcher current="rider" />
          </div>
          <div className="portal-header-right">
            {user?.canDeliver && (
              <span
                className={`rider-top-status ${online ? "online" : ""}`}
                aria-label={online ? "接单中" : "休息中"}
              >
                <i />
                {online ? "接单中" : "休息中"}
                {!!profile.data?.openHallCount && (
                  <em>· 大厅 {profile.data.openHallCount} 单</em>
                )}
              </span>
            )}
            <AccountMenu />
          </div>
        </div>
      </header>
      <main className="portal-main rider-portal-main">
        <Outlet context={profile} />
      </main>
    </div>
  );
}
