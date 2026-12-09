import { useShop } from "@/features/cart/ShopContext";
import { recoverOperation } from "@/lib/api";
import type { Order } from "@/types";
export function RecoveryBanner() {
  const s = useShop();
  if (!s.recovery) return null;
  return (
    <aside className="recovery-banner">
      <strong>上一次交易结果待核实</strong>
      <button
        className="secondary"
        disabled={s.busy}
        onClick={() =>
          void s.run(async () => {
            const result = await recoverOperation<Order>(s.recovery!);
            await s.refresh();
            if (result?.id) s.navigate("/orders/" + result.id);
          })
        }
      >
        查询并重试
      </button>
    </aside>
  );
}
