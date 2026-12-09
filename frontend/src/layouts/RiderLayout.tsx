import { Link, Outlet } from "react-router";
import { Bike } from "lucide-react";
export default function RiderLayout() {
  return (
    <div className="rider-layout">
      <header>
        <b>
          <Bike size={21} /> 吃了吗 · 骑手端
        </b>
        <Link to="/">返回点餐商城 ↗</Link>
      </header>
      <main>
        <Outlet />
      </main>
    </div>
  );
}
