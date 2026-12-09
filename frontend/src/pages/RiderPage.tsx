import RiderPanel from "@/features/rider/RiderPanel";
import { useShop } from "@/features/cart/ShopContext";
export default function RiderPage() {
  const s = useShop();
  return <RiderPanel user={s.user!} onComplete={s.auth.complete} />;
}
