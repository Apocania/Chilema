import { Link } from "react-router";
import { Clock } from "lucide-react";
import { FoodImage } from "@/components/common/FoodImage";
import { useShop } from "@/features/cart/ShopContext";
import { money } from "@/lib/api";
import type { Store } from "@/types";
export function StoreCard({ store: st }: { store: Store }) {
  const s = useShop(),
    coupon = s.coupons.find(
      (c) =>
        c.storeId === st.id &&
        (c.state === "UNCLAIMED" || c.state === "AVAILABLE"),
    );
  return (
    <article className="venue-card">
      <Link to={"/store/" + st.id} className="venue-link">
        <div className="venue-photo">
          <FoodImage storeId={st.id} name={st.name} image={st.image} eager />
          <span>
            <Clock size={13} />
            {st.etaMinutes} 分钟
          </span>
          {!st.open && <b className="closed">休息中</b>}
        </div>
        <div className="venue-copy">
          <small>
            {st.category}
            {!!st.monthlySales && " · 月售 " + st.monthlySales}
          </small>
          <h3>{st.name}</h3>
          <p>
            起送 {money(st.minSpend)} · 配送 {money(st.deliveryFee)} · 包装{" "}
            {money(st.packagingFee)}
          </p>
        </div>
      </Link>
      <footer>
        {st.discountAmount > 0 && (
          <em>
            满{st.discountThreshold / 100}减{st.discountAmount / 100}
          </em>
        )}
        {coupon && (
          <button
            disabled={s.busy || coupon.state !== "UNCLAIMED"}
            onClick={() => void s.run(() => s.claim(coupon))}
          >
            {coupon.state === "UNCLAIMED" ? "领 " : "已领 "}
            {money(coupon.discount)} 券
          </button>
        )}
      </footer>
    </article>
  );
}
