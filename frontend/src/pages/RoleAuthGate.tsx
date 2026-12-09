import { Link } from "react-router";
import { ArrowLeft, Bike, Store, Utensils } from "lucide-react";
import { AuthForm } from "@/features/auth/AuthDialog";
import { useShop } from "@/features/cart/ShopContext";
import {
  portalHome,
  rememberPortal,
  resolveLandingPath,
  type Portal,
} from "@/features/auth/portal";

export function RoleAuthGate({
  portal,
  redirectPath,
}: {
  portal: Exclude<Portal, "consumer">;
  redirectPath: string;
}) {
  const s = useShop();
  const isMerchant = portal === "merchant";
  const Icon = isMerchant ? Store : Bike;

  return (
    <div className={`role-gate is-${portal}`}>
      <header className="welcome-header">
        <Link to="/" className="wordmark" aria-label="吃了吗首页">
          <b>
            <Utensils size={20} />
          </b>
          <span>吃了吗</span>
        </Link>
        <Link to="/welcome" className="welcome-guest-link">
          <ArrowLeft size={15} />
          选择其他身份
        </Link>
      </header>
      <main className="role-gate-main">
        <section className="role-gate-hero">
          <span className="role-gate-badge">
            <Icon size={16} />
            {isMerchant ? "吃了吗 · 商家经营旗舰端" : "吃了吗 · 骑手极速配送端"}
          </span>
          <h1>
            {isMerchant
              ? "把每一道招牌好菜，热乎交到食客手中"
              : "一键开工接单，每一程都清晰可控"}
          </h1>
          <p>
            {isMerchant
              ? "登录后直达门店经营主页：查看今日营收与 7 日趋势、实时处理接单与出餐、画廊式管理菜单与实时预览店铺装修。"
              : "登录后直达骑手配送主页：实时扫描周边出餐单、双段式模拟路线指引、大字号电子取餐牌与今日战绩统计。"}
          </p>
        </section>
        <section className="role-gate-card">
          <AuthForm
            defaultMode="login"
            intent={portal}
            allowedModes={
              isMerchant ? ["login", "merchant"] : ["login", "rider"]
            }
            pending={s.auth.pending}
            onComplete={(user, notice, targetIntent) => {
              s.auth.complete(user, notice);
              if (isMerchant) {
                if (user.role === "MERCHANT") {
                  rememberPortal(user.id, "merchant");
                  s.navigate(
                    redirectPath.startsWith("/merchant")
                      ? redirectPath
                      : "/merchant/overview",
                    { replace: true },
                  );
                } else {
                  s.navigate("/");
                  s.openSheet("onboard");
                }
                return;
              }
              rememberPortal(user.id, "rider");
              const landing = resolveLandingPath(user, targetIntent ?? "rider");
              s.navigate(
                user.canDeliver ? portalHome("rider") : landing.path,
                { replace: true },
              );
            }}
          />
        </section>
      </main>
    </div>
  );
}
