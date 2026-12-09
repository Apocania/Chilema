import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api, money, timestamp } from "@/lib/api";
import { useShop } from "@/features/cart/ShopContext";
import type { Ledger } from "@/types";
export function WalletSection() {
  const s = useShop(),
    [filter, setFilter] = useState("ALL"),
    ledger = useQuery({
      queryKey: ["ledger", s.user?.id],
      queryFn: ({ signal }) => api<Ledger[]>("/wallet/ledger", { signal }),
    });
  const rows = ledger.data ?? [],
    now = new Date(),
    month = rows.filter(
      (l) =>
        new Date(l.createdAt).getMonth() === now.getMonth() &&
        new Date(l.createdAt).getFullYear() === now.getFullYear(),
    );
  const stats = (list: Ledger[], type: string) =>
    Math.abs(
      list.filter((l) => l.type === type).reduce((sum, l) => sum + l.amount, 0),
    );
  return (
    <>
      <section className="wallet-card">
        <div>
          <p>模拟钱包余额</p>
          <h2>{s.wallet.data ? money(s.wallet.data.balance) : "读取中"}</h2>
          <small>
            本月消费 {money(stats(month, "PAYMENT"))} · 本月退款{" "}
            {money(stats(month, "REFUND"))}
          </small>
        </div>
      </section>
      <div className="section-title">
        <h2>收支明细</h2>
        <select
          aria-label="流水筛选"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="ALL">全部</option>
          <option value="PAYMENT">付款</option>
          <option value="REFUND">退款</option>
        </select>
      </div>
      <div className="ledger-list">
        {ledger.isError && (
          <button onClick={() => void ledger.refetch()}>重新加载流水</button>
        )}
        {rows
          .filter((l) => filter === "ALL" || l.type === filter)
          .map((l) => (
            <div className="ledger-row" key={l.id}>
              <div>
                {l.type === "OPENING" ? (
                  "开户模拟余额"
                ) : (
                  <Link to={"/orders/" + l.orderId}>
                    {l.type === "REFUND" ? "订单退款" : "订单付款"}
                  </Link>
                )}
                <small>{timestamp(l.createdAt)}</small>
              </div>
              <strong>
                {l.amount > 0 ? "+" : ""}
                {money(l.amount)}
              </strong>
            </div>
          ))}
      </div>
    </>
  );
}
