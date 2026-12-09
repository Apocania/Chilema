import { Card, Skeleton } from "@/components/ui/primitives";
import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { useShop } from "@/features/cart/ShopContext";
import { api, ApiError, money, transaction } from "@/lib/api";
import { Fees } from "@/features/checkout/CheckoutFees";
import { FoodImage } from "@/components/common/FoodImage";
import { Countdown } from "@/components/common/Countdown";
import { EmptyState } from "@/components/common/EmptyState";
import type { Quote, Order } from "@/types";
export default function CheckoutPage() {
  const s = useShop(),
    [selected, setSelected] = useState<number | null | undefined>(undefined),
    [warning, setWarning] = useState(""),
    [expired, setExpired] = useState(false);
  const coupons = s.coupons.filter((c) => c.storeId === s.cart.storeId),
    eligible = coupons
      .filter((c) => c.state === "AVAILABLE" && c.threshold <= s.subtotal)
      .sort((a, b) => b.discount - a.discount);
  const couponId =
    selected === null
      ? null
      : (eligible.find((c) => c.id === selected)?.id ??
        eligible[0]?.id ??
        null);
  const quote = useQuery({
    queryKey: [
      "quote",
      s.user?.id,
      s.cart.version,
      s.address?.id,
      s.address?.detail,
      s.address?.recipient,
      couponId,
    ],
    queryFn: ({ signal }) =>
      api<Quote>("/quotes", {
        method: "POST",
        body: JSON.stringify({
          addressId: s.address?.id,
          couponId:
            eligible.find((c) => c.id === couponId)?.userCouponId ?? null,
        }),
        signal,
      }),
    enabled:
      !!s.address && !!s.user && s.quantity > 0 && s.couponQuery.isSuccess,
    staleTime: 0,
    retry: false,
  });
  const q = quote.data,
    short =
      q && s.wallet.data ? q.snapshot.fees.total - s.wallet.data.balance : 0;
  useEffect(() => {
    setExpired(false);
    if (!q) return;
    const t = setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(q.expiresAt) - Date.now()),
    );
    return () => clearTimeout(t);
  }, [q]);
  if (!s.quantity)
    return s.cartQuery.isPending ? (
      <Skeleton />
    ) : (
      <EmptyState>
        购物车为空，<Link to="/">去选餐</Link>
      </EmptyState>
    );
  return (
    <section aria-label="确认这一餐" className="checkout-page">
      <h1>确认这一餐</h1>
      <div className="checkout-grid">
        <div className="stack">
          <Card>
            <div className="row-between">
              <h2>收货地址</h2>
              <button
                className="secondary"
                onClick={() => s.openSheet("address")}
              >
                更换地址
              </button>
            </div>
            <h3>
              {s.address?.recipient} <small>{s.address?.label}</small>
            </h3>
            <p>{s.address?.detail}</p>
            <small>预计 {s.cartStore?.etaMinutes} 分钟送达</small>
          </Card>
          <Card>
            <h2>{s.cartStore?.name}</h2>
            {s.cart.items.map((i) => (
              <div className="meal-line" key={i.skuId}>
                <FoodImage
                  productId={i.productId}
                  image={i.image}
                  name={i.name}
                />
                <div>
                  <b>{i.name}</b>
                  <small>
                    {i.skuName} × {i.quantity} {i.note}
                  </small>
                </div>
                <strong>{money(i.price * i.quantity)}</strong>
              </div>
            ))}
          </Card>
          <Card>
            <h2>优惠券</h2>
            <div className="tickets">
              {coupons
                .filter((c) => ["AVAILABLE", "UNCLAIMED"].includes(c.state))
                .map((c) => (
                  <button
                    key={c.id}
                    aria-pressed={c.id === couponId}
                    disabled={
                      s.busy ||
                      (c.state === "AVAILABLE" && s.subtotal < c.threshold)
                    }
                    onClick={() =>
                      void s.run(async () => {
                        if (c.state === "UNCLAIMED") await s.claim(c);
                        setSelected(c.id);
                      })
                    }
                  >
                    <b>{money(c.discount)}</b>
                    <span>
                      {c.name}
                      <small>
                        {c.state === "UNCLAIMED"
                          ? "领券" + (s.subtotal >= c.threshold ? "并使用" : "")
                          : s.subtotal < c.threshold
                            ? "还差 " +
                              money(c.threshold - s.subtotal) +
                              " 可用"
                            : "满 " + money(c.threshold) + " 可用"}
                      </small>
                    </span>
                  </button>
                ))}
            </div>
            <label htmlFor="coupon">优惠券</label>
            <select
              id="coupon"
              value={couponId ?? ""}
              onChange={(e) =>
                setSelected(e.target.value ? Number(e.target.value) : null)
              }
            >
              <option value="">不使用优惠券</option>
              {eligible.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name +
                    " · 满 " +
                    money(c.threshold) +
                    " 减 " +
                    money(c.discount)}
                </option>
              ))}
            </select>
          </Card>
        </div>
        <aside className="surface checkout-cost">
          <h2>订单费用</h2>
          {warning && <p role="alert">{warning}</p>}
          {quote.isFetching ? (
            <Skeleton />
          ) : quote.isError || s.couponQuery.isError ? (
            <EmptyState
              retry={() => {
                void s.couponQuery.refetch();
                void quote.refetch();
              }}
            >
              {quote.error?.message ?? "优惠券读取失败"}
            </EmptyState>
          ) : q ? (
            <>
              <Fees snapshot={q.snapshot} />
              <p>
                报价剩余 <Countdown until={q.expiresAt} />
              </p>
              <p>
                模拟钱包余额{" "}
                {s.wallet.data ? money(s.wallet.data.balance) : "读取中"}
              </p>
              {short > 0 && <p className="warning">余额还差 {money(short)}</p>}
              <button
                className="primary full"
                disabled={s.busy || !!s.recovery}
                onClick={() =>
                  void s.run(async () => {
                    if (expired) {
                      await quote.refetch();
                      setWarning("报价已更新，请确认费用后提交");
                      return;
                    }
                    try {
                      const order = await transaction<Order>(
                        s.user!.id,
                        "PLACE_ORDER",
                        "/orders",
                        q.quoteId,
                        { quoteId: q.quoteId, cartVersion: q.cartVersion },
                      );
                      s.qc.setQueryData(["order", s.user!.id, order.id], order);
                      s.navigate("/orders/" + order.id);
                      await s.refresh();
                    } catch (e) {
                      if (
                        e instanceof ApiError &&
                        [
                          "PRICE_CHANGED",
                          "QUOTE_EXPIRED",
                          "OUT_OF_STOCK",
                          "CART_CHANGED",
                        ].includes(e.code)
                      ) {
                        setWarning("价格或库存已变化，请核对新报价后再次提交");
                        await s.cartQuery.refetch();
                        await quote.refetch();
                      }
                      throw e;
                    }
                  })
                }
              >
                {expired ? "重新核价" : "提交订单"}
              </button>
            </>
          ) : (
            <p>请选择地址以获取报价</p>
          )}
        </aside>
      </div>
    </section>
  );
}
