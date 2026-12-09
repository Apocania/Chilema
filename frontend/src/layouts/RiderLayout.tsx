import { Link, Outlet } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Bike } from "lucide-react";
import { useShop } from "@/features/cart/ShopContext";
import type { RiderProfile } from "@/features/rider/types";
import { api } from "@/lib/api";

export default function RiderLayout() {
  const { user } = useShop();
  const profile = useQuery({
    queryKey: ["rider", user?.id, "profile"],
    queryFn: ({ signal }) => api<RiderProfile>("/rider/me", { signal }),
    enabled: !!user?.canDeliver,
    refetchInterval: 10000,
    refetchOnWindowFocus: "always",
  });
  const name = user?.displayName || user?.username;
  return (
    <div className="rider-layout">
      <header className="rider-topbar">
        <div className="rider-topbar-inner">
          <div className="rider-brand">
            <span className="rider-mark">
              <Bike aria-hidden="true" size={23} />
            </span>
            <strong>吃了吗</strong>
            <span className="rider-brand-tail">骑手配送端</span>
          </div>
          <div className="rider-identity">
            <span className="rider-avatar" title={name} aria-label={name}>
              {name?.slice(0, 1)}
              {user?.canDeliver && (
                <i
                  className={profile.data?.acceptingTasks ? "online" : ""}
                  aria-label={
                    profile.data?.acceptingTasks ? "接单中" : "休息中"
                  }
                />
              )}
            </span>
            <span className="rider-nickname">{name}</span>
            <Link to="/" aria-label="返回点餐商城">
              <span>返回点餐商城</span>
              <ArrowUpRight size={16} />
            </Link>
          </div>
        </div>
      </header>
      <main className="rider-main">
        <Outlet context={profile} />
      </main>
    </div>
  );
}
