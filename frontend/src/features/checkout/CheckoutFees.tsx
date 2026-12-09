import { money } from "@/lib/api";
import type { Snapshot } from "@/types";

export function Fees({ snapshot }: { snapshot: Snapshot }) {
  const f = snapshot.fees;
  return (
    <div className="fees">
      <div>
        <span>商品金额</span>
        <span>{money(f.subtotal)}</span>
      </div>
      <div>
        <span>包装费</span>
        <span>{money(f.packagingFee)}</span>
      </div>
      <div>
        <span>配送费</span>
        <span>{money(f.deliveryFee)}</span>
      </div>
      {f.storeDiscount > 0 && (
        <div className="discount">
          <span>店铺满减</span>
          <span>−{money(f.storeDiscount)}</span>
        </div>
      )}
      {f.couponDiscount > 0 && (
        <div className="discount">
          <span>优惠券</span>
          <span>−{money(f.couponDiscount)}</span>
        </div>
      )}
      <div className="total">
        <span>应付合计</span>
        <strong>{money(f.total)}</strong>
      </div>
    </div>
  );
}
