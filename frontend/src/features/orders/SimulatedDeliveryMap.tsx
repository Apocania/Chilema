import type { Order } from "@/types";
export function SimulatedDeliveryMap({ order: o }: { order: Order }) {
  const delivered = o.fulfillmentState === "COMPLETED",
    moving =
      o.fulfillmentState === "DELIVERING" ||
      o.deliverySummary?.status === "PICKED_UP";
  const [x, y] = delivered ? [300, 30] : moving ? [192, 54] : [54, 84];
  return (
    <figure className="delivery-map">
      <svg viewBox="0 0 360 112" role="img" aria-label="模拟配送路线">
        <defs>
          <pattern
            id="blocks"
            width="56"
            height="42"
            patternTransform="rotate(-12)"
            patternUnits="userSpaceOnUse"
          >
            <rect width="49" height="34" rx="5" fill="#e2e8de" />
          </pattern>
        </defs>
        <rect width="360" height="112" fill="url(#blocks)" />
        <path
          d="M54 84 H115 Q128 84 128 70 V65 Q128 54 145 54 H220 Q235 54 238 42 Q240 30 255 30 H300"
          fill="none"
          stroke="#e87337"
          strokeWidth="5"
          strokeDasharray="7 3"
        />
        <g fill="#283a32">
          <circle cx="54" cy="84" r="6" />
          <circle cx="300" cy="30" r="6" />
        </g>
        <circle
          className="pulse-point"
          cx={x}
          cy={y}
          r="12"
          fill="#f17431"
          opacity=".3"
        />
        <circle cx={x} cy={y} r="6" fill="#ac3817" />
      </svg>
      <figcaption>
        <span>门店 · {o.snapshot.storeName}</span>
        <small>模拟配送路线</small>
        <span>收货地址</span>
      </figcaption>
      {o.deliverySummary?.hasIssue && (
        <p role="alert" className="warning">
          配送异常处理中
        </p>
      )}
    </figure>
  );
}
