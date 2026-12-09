import MerchantPanel from "@/features/merchant/MerchantPanel";
import { useShop } from "@/features/cart/ShopContext";
export default function MerchantPage() {
  const s = useShop();
  return (
    <MerchantPanel
      user={s.user!}
      onStoreChanged={s.refresh}
      onNotice={s.setNotice}
    />
  );
}
