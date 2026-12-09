import { useOutletContext } from "react-router";
import type { UseQueryResult } from "@tanstack/react-query";
import RiderPanel from "@/features/rider/RiderPanel";
import { RiderOnboarding } from "@/features/rider/RiderOnboarding";
import type { RiderProfile } from "@/features/rider/types";
import { useShop } from "@/features/cart/ShopContext";
import "@/styles/rider.css";

export default function RiderPage() {
  const { user, auth } = useShop();
  const profile = useOutletContext<UseQueryResult<RiderProfile>>();
  if (!user) return null;
  return user.canDeliver ? (
    <RiderPanel user={user} profile={profile} />
  ) : (
    <RiderOnboarding user={user} onComplete={auth.complete} />
  );
}
