import { useId } from "react";
import { Bike, Clock3, Navigation, TriangleAlert } from "lucide-react";
import { useNow } from "./constants";
import type { Active } from "./types";

function StageClock({
  start,
  picked,
}: {
  start?: string | null;
  picked: boolean;
}) {
  const now = useNow(1000);
  const seconds = start
    ? Math.max(0, Math.floor((now - Date.parse(start)) / 1000))
    : NaN;
  const elapsed = Number.isFinite(seconds)
    ? String(Math.floor(seconds / 60)).padStart(2, "0") +
      ":" +
      String(seconds % 60).padStart(2, "0")
    : "—";
  return (
    <span className="rider-clock">
      <Clock3 size={13} />
      {picked ? "取餐已用" : "接单已用"} <time>{elapsed}</time>
    </span>
  );
}

export function RiderRouteCard({ task }: { task: Active }) {
  const picked = task.status === "PICKED_UP";
  const blocks = useId();
  const firstLeg = "M26 78 H75 Q82 78 85 71 L98 46 Q101 40 109 40 H162";
  const secondLeg = "M162 40 H205 Q212 40 216 46 L233 70 Q237 76 244 76 H326";
  const [x, y] = picked ? [230, 66] : [84, 72];
  return (
    <figure
      aria-label="配送导航路线"
      className={
        "rider-route " +
        (picked ? "delivery-leg" : "pickup-leg") +
        (task.issue ? " interrupted" : "")
      }
    >
      <figcaption>
        <span>
          <Navigation size={15} />
          {picked ? "阶段 2/2 · 极速送往收货点" : "阶段 1/2 · 前往门店取餐"}
        </span>
        <StageClock
          start={picked ? task.pickedUpAt : task.claimedAt}
          picked={picked}
        />
      </figcaption>
      <div className="rider-route-map">
        {task.issue && (
          <p className="rider-route-alert">
            <TriangleAlert size={14} />
            异常挂起中，等待门店处理 · {task.issue}
          </p>
        )}
        <span className="rider-map-note">推荐路线</span>
        <svg
          viewBox="0 0 354 112"
          role="img"
          aria-label={
            picked
              ? "从门店送往收货点的推荐路线"
              : "从骑手位置前往门店的推荐路线"
          }
          preserveAspectRatio="xMidYMid meet"
        >
          <defs>
            <pattern
              id={blocks}
              width="52"
              height="36"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(-13)"
            >
              <rect
                x="3"
                y="3"
                width="31"
                height="27"
                rx="3"
                fill="var(--map-block)"
              />
              <rect
                x="37"
                y="3"
                width="12"
                height="27"
                rx="2"
                fill="var(--map-block)"
              />
            </pattern>
          </defs>
          <rect width="354" height="112" fill={"url(#" + blocks + ")"} />
          <path
            d="M253 -16 Q230 24 265 53 T285 125"
            fill="none"
            stroke="#cbdedb"
            strokeWidth="13"
          />
          <path
            d="M0 22 H180 L250 103 H354 M0 96 L70 25 L135 25 M148 112 L171 59 L286 6"
            fill="none"
            stroke="#fff"
            strokeWidth="5"
          />
          <g fill="none" strokeLinecap="round" strokeLinejoin="round">
            <path d={firstLeg} stroke="white" strokeWidth="8" />
            <path d={secondLeg} stroke="white" strokeWidth="8" />
            <path
              d={firstLeg}
              className={picked ? "rider-path-complete" : "rider-path-active"}
            />
            <path
              d={secondLeg}
              className={picked ? "rider-path-active" : "rider-path-planned"}
            />
          </g>
          <circle
            cx="26"
            cy="78"
            r="5"
            fill="#fff"
            stroke="#64748b"
            strokeWidth="2"
          />
          <g transform="translate(162 40)">
            <circle r="11" fill={picked ? "#496b64" : "#ba4310"} />
            <text y="3.5">取</text>
          </g>
          <g transform="translate(326 76)">
            <circle r="11" fill={picked ? "#047857" : "#7b8985"} />
            <text y="3.5">送</text>
          </g>
          <g
            transform={"translate(" + x + " " + y + ")"}
            className="rider-map-bike"
          >
            <circle className="rider-location-pulse" r="18" />
            <circle r="12" stroke="white" strokeWidth="2" />
            <Bike
              x="-8"
              y="-8"
              width="16"
              height="16"
              stroke="white"
              strokeWidth="2"
            />
          </g>
        </svg>
      </div>
      <div className="rider-anchors">
        <div>
          <i />
          <span>{picked ? task.storeName : "骑手当前位置"}</span>
        </div>
        <div>
          <i />
          <span>
            {picked
              ? [task.address.label, task.address.detail]
                  .filter(Boolean)
                  .join(" · ")
              : task.storeName + " · " + task.pickupPoint}
          </span>
        </div>
      </div>
    </figure>
  );
}
