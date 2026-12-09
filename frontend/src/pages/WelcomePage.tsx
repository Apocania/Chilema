import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  ArrowLeft,
  ArrowRight,
  Bike,
  CheckCircle2,
  Sparkles,
  Store,
  Utensils,
} from "lucide-react";
import { AuthForm, type AuthMode } from "@/features/auth/AuthDialog";
import { FoodImage } from "@/components/common/FoodImage";
import { useShop } from "@/features/cart/ShopContext";
import {
  portalHome,
  rememberPortal,
  resolveLandingPath,
  type Portal,
} from "@/features/auth/portal";

const ROLES: {
  id: Portal;
  badge: string;
  title: string;
  subtitle: string;
  perks: string[];
  image: string;
  registerMode: AuthMode;
  Icon: typeof Utensils;
}[] = [
  {
    id: "consumer",
    badge: "食客点餐",
    title: "逛附近好店，热饭准时到",
    subtitle: "高清实拍菜单、满减神券与 AI 智能帮选餐",
    perks: ["一键领店券 + 购物车动态凑单", "AI 选餐助手实时比价算优惠", "模拟钱包秒付 + 实时配送路线"],
    image: "rice",
    registerMode: "consumer",
    Icon: Utensils,
  },
  {
    id: "merchant",
    badge: "商家经营",
    title: "高颜值门店经营旗舰主页",
    subtitle: "实时接单看板、可视化画廊菜单与 7 日经营分析",
    perks: ["首屏待办直操 + 7日营业额趋势", "美食画廊菜单与多维组合规格", "店铺装修支持所见即所得实时预览"],
    image: "noodle",
    registerMode: "merchant",
    Icon: Store,
  },
  {
    id: "rider",
    badge: "骑手配送",
    title: "一键开工，高效顺滑跑单",
    subtitle: "城市路网开工雷达、双段模拟导航路线与战绩统计",
    perks: ["一步注册即刻开通骑手资格", "电子大字号取餐牌与餐品核对清单", "今日战绩统计与 4 节点耗时足迹"],
    image: "tea",
    registerMode: "rider",
    Icon: Bike,
  },
];

export default function WelcomePage() {
  const s = useShop();
  const [params] = useSearchParams();
  const initialRole = (
    ["consumer", "merchant", "rider"].includes(params.get("role") ?? "")
      ? params.get("role")
      : "merchant"
  ) as Portal;
  const [selected, setSelected] = useState<Portal>(initialRole);
  const [subMode, setSubMode] = useState<"login" | "register">("login");

  const active = ROLES.find((r) => r.id === selected) ?? ROLES[0];
  const formMode: AuthMode =
    subMode === "login" ? "login" : active.registerMode;

  return (
    <div className={`welcome-page theme-${selected}`}>
      <header className="welcome-header">
        <Link to="/" className="wordmark" aria-label="吃了吗首页">
          <b>
            <Utensils size={20} />
          </b>
          <span>吃了吗</span>
        </Link>
        <Link to="/" className="welcome-guest-link">
          <ArrowLeft size={15} />
          返回点餐大厅先逛逛
        </Link>
      </header>

      <main className="welcome-main">
        <section className="welcome-intro">
          <span className="welcome-pill">
            <Sparkles size={14} /> 三端身份专属直达 · 同账号自由切换
          </span>
          <h1>选择你的身份，直达专属主页</h1>
          <p>
            无论是想好好吃一顿的食客、用心经营的店长，还是穿梭城市的骑手，登录后都将直接进入为你打造的旗舰空间。
          </p>
        </section>

        <section className="welcome-cards" aria-label="身份选择">
          {ROLES.map((role) => {
            const Icon = role.Icon;
            const isSelected = role.id === selected;
            return (
              <button
                key={role.id}
                type="button"
                className={`welcome-role-card is-${role.id} ${isSelected ? "selected" : ""}`}
                aria-pressed={isSelected}
                onClick={() => {
                  setSelected(role.id);
                }}
              >
                <div className="welcome-role-cover">
                  <FoodImage image={role.image} name={role.badge} />
                  <span className="welcome-role-badge">
                    <Icon size={15} />
                    {role.badge}
                  </span>
                </div>
                <div className="welcome-role-body">
                  <h2>{role.title}</h2>
                  <p>{role.subtitle}</p>
                  <ul>
                    {role.perks.map((perk) => (
                      <li key={perk}>
                        <CheckCircle2 size={14} />
                        {perk}
                      </li>
                    ))}
                  </ul>
                </div>
              </button>
            );
          })}
        </section>

        <section className="welcome-auth-box" aria-label={`${active.badge}入口`}>
          <div className="welcome-auth-head">
            <div>
              <span className={`welcome-active-tag is-${selected}`}>
                <active.Icon size={15} />
                当前选择：{active.badge}
              </span>
              <h2>
                {subMode === "login"
                  ? `登录进入${active.badge}主页`
                  : active.id === "merchant"
                    ? "注册商家并创建店铺"
                    : active.id === "rider"
                      ? "一步注册成为骑手"
                      : "注册新食客账号"}
              </h2>
            </div>
            <div className="welcome-submode" role="group" aria-label="登录或注册">
              <button
                type="button"
                aria-pressed={subMode === "login"}
                onClick={() => setSubMode("login")}
              >
                已有账号登录
              </button>
              <button
                type="button"
                aria-pressed={subMode === "register"}
                onClick={() => setSubMode("register")}
              >
                {active.id === "merchant"
                  ? "新商家开店"
                  : active.id === "rider"
                    ? "新骑手注册"
                    : "注册新账号"}
              </button>
            </div>
          </div>

          {s.user ? (
            <div className="welcome-signed-in">
              <p>
                当前已登录为 <strong>{s.user.displayName}</strong>（
                {s.user.username}），可直接进入对应主页：
              </p>
              <div className="welcome-signed-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    if (selected === "merchant" && s.user!.role !== "MERCHANT") {
                      s.navigate("/");
                      s.openSheet("onboard");
                      return;
                    }
                    rememberPortal(s.user!.id, selected);
                    s.navigate(portalHome(selected));
                  }}
                >
                  进入{active.badge}主页
                  <ArrowRight size={16} />
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => void s.auth.logout()}
                >
                  切换其他账号
                </button>
              </div>
            </div>
          ) : (
            <AuthForm
              key={`${selected}-${formMode}`}
              defaultMode={formMode}
              intent={selected}
              allowedModes={[formMode]}
              pending={s.auth.pending}
              onComplete={(user, notice, targetIntent) => {
                s.auth.complete(user, notice);
                if (
                  targetIntent === "merchant" &&
                  user.role !== "MERCHANT"
                ) {
                  s.navigate("/");
                  s.openSheet("onboard");
                  return;
                }
                if (subMode === "register" && selected === "merchant") {
                  rememberPortal(user.id, "merchant");
                  s.navigate("/merchant/catalog");
                  return;
                }
                const target = resolveLandingPath(user, targetIntent ?? selected);
                s.navigate(target.path, { replace: true });
              }}
            />
          )}
        </section>
      </main>
    </div>
  );
}
