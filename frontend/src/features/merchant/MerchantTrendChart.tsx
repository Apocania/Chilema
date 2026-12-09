import { useState } from "react";
import { TrendingUp } from "lucide-react";
import { money } from "@/lib/api";
import type { MerchantDailyPoint } from "@/types";

export function MerchantTrendChart({
  points,
  loading,
}: {
  points: MerchantDailyPoint[];
  loading: boolean;
}) {
  const [metric, setMetric] = useState<"revenue" | "orders">("revenue");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (loading && !points.length) {
    return <div className="skeleton" style={{ minHeight: 210 }} />;
  }

  const values = points.map((p) =>
    metric === "revenue" ? p.paidRevenue : p.paidOrders,
  );
  const maxVal = Math.max(metric === "revenue" ? 1000 : 1, ...values);
  const totalRevenue = points.reduce((sum, p) => sum + p.paidRevenue, 0);
  const totalOrders = points.reduce((sum, p) => sum + p.paidOrders, 0);

  const w = 680;
  const h = 186;
  const padL = 52;
  const padR = 24;
  const padT = 22;
  const padB = 34;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const coords = points.map((p, i) => {
    const x =
      points.length <= 1
        ? padL + innerW / 2
        : padL + (i / (points.length - 1)) * innerW;
    const v = values[i];
    const y = padT + innerH - (v / maxVal) * innerH;
    return { x, y, point: p, value: v };
  });

  const linePath = coords.map((c) => `${c.x},${c.y}`).join(" ");
  const areaPath =
    coords.length > 0
      ? `M ${coords[0].x} ${padT + innerH} ` +
        coords.map((c) => `L ${c.x} ${c.y}`).join(" ") +
        ` L ${coords[coords.length - 1].x} ${padT + innerH} Z`
      : "";

  const active = hoverIdx !== null ? coords[hoverIdx] : coords[coords.length - 1];

  return (
    <section className="merchant-card trend-card" aria-label="近 7 日经营趋势">
      <div className="merchant-card-head">
        <div>
          <h2>
            <TrendingUp size={18} />
            近 {points.length || 7} 日经营趋势
          </h2>
          <p className="muted">
            区间合计 {totalOrders} 单 · 营业额 {money(totalRevenue)}
            {active
              ? ` · 选中 ${active.point.date}：${active.point.paidOrders} 单 / ${money(active.point.paidRevenue)}`
              : ""}
          </p>
        </div>
        <div className="trend-switch" role="group" aria-label="趋势指标切换">
          <button
            type="button"
            aria-pressed={metric === "revenue"}
            onClick={() => setMetric("revenue")}
          >
            营业额
          </button>
          <button
            type="button"
            aria-pressed={metric === "orders"}
            onClick={() => setMetric("orders")}
          >
            成单数
          </button>
        </div>
      </div>

      <svg
        className="trend-svg"
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={metric === "revenue" ? "近7日营业额趋势图" : "近7日成单趋势图"}
      >
        <defs>
          <linearGradient id="merchantTrendFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ff5a1f" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#ff5a1f" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((ratio) => {
          const y = padT + innerH * (1 - ratio);
          const tick = Math.round(maxVal * ratio);
          return (
            <g key={ratio}>
              <line
                x1={padL}
                y1={y}
                x2={w - padR}
                y2={y}
                stroke="#ebe7e2"
                strokeDasharray={ratio === 0 ? undefined : "4 4"}
              />
              <text x={padL - 8} y={y + 4} textAnchor="end" className="trend-axis">
                {metric === "revenue" ? `¥${Math.round(tick / 100)}` : tick}
              </text>
            </g>
          );
        })}
        {areaPath && <path d={areaPath} fill="url(#merchantTrendFill)" />}
        {linePath && (
          <polyline
            fill="none"
            stroke="#ff5a1f"
            strokeWidth="3"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={linePath}
          />
        )}
        {coords.map((c, i) => {
          const isHot = hoverIdx === i;
          return (
            <g
              key={c.point.fullDate}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              style={{ cursor: "pointer" }}
            >
              <circle
                cx={c.x}
                cy={c.y}
                r={isHot ? 7 : 4.5}
                fill={isHot ? "#ff5a1f" : "#ffffff"}
                stroke="#ff5a1f"
                strokeWidth={isHot ? 3 : 2.5}
              />
              <text
                x={c.x}
                y={h - 10}
                textAnchor="middle"
                className="trend-axis"
              >
                {c.point.date}
              </text>
            </g>
          );
        })}
      </svg>
    </section>
  );
}
