import { useEffect, useState } from "react";
export function Countdown({ until }: { until: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const n = Math.max(0, Math.ceil((Date.parse(until) - now) / 1000));
  return (
    <time dateTime={until}>
      {Math.floor(n / 60)}:{String(n % 60).padStart(2, "0")}
    </time>
  );
}
