import { Component, lazy, Suspense, useEffect, type ReactNode } from "react";
import {
  Routes,
  Route,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router";
import { AuthProvider } from "@/features/auth/AuthProvider";
import AuthDialog from "@/features/auth/AuthDialog";
import MerchantOnboarding from "@/features/auth/MerchantOnboardingDialog";
import {
  hasSessionLanded,
  rememberPortal,
  resolveLandingPath,
  type Portal,
} from "@/features/auth/portal";
import { ShopProvider, useShop } from "@/features/cart/ShopContext";
import { RecoveryBanner } from "@/components/common/RecoveryBanner";
import ConsumerLayout from "@/layouts/ConsumerLayout";
import MerchantLayout from "@/layouts/MerchantLayout";
import RiderLayout from "@/layouts/RiderLayout";
import HomePage from "@/pages/HomePage";
import StorePage from "@/pages/StorePage";
import WelcomePage from "@/pages/WelcomePage";
import { RoleAuthGate } from "@/pages/RoleAuthGate";

const CheckoutPage = lazy(() => import("@/pages/CheckoutPage"));
const OrdersPage = lazy(() => import("@/pages/OrdersPage"));
const OrderDetailPage = lazy(() => import("@/pages/OrderDetailPage"));
const AccountPage = lazy(() => import("@/pages/AccountPage"));
const AssistantPage = lazy(() => import("@/pages/AssistantPage"));
const MerchantPage = lazy(() => import("@/pages/MerchantPage"));
const RiderPage = lazy(() => import("@/pages/RiderPage"));

function Guard({
  portal = "consumer",
}: {
  portal?: Portal;
}) {
  const s = useShop();
  const { pathname } = useLocation();
  if (s.auth.pending) return <div className="skeleton" />;
  if (!s.user) {
    if (portal === "merchant" || portal === "rider") {
      return <RoleAuthGate portal={portal} redirectPath={pathname} />;
    }
    return (
      <AuthDialog
        onComplete={(user, notice, intent) => {
          s.auth.complete(user, notice);
          if (intent && intent !== "consumer") {
            const target = resolveLandingPath(user, intent);
            s.navigate(target.path, { replace: true });
          }
        }}
        onClose={() => s.navigate("/")}
      />
    );
  }
  if (portal === "merchant" && s.user.role !== "MERCHANT")
    return <Navigate to="/" replace />;
  return <Outlet />;
}

function HomeWithPortalRedirect() {
  const s = useShop();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (s.auth.pending || !s.user) return;
    const isLabStore =
      import.meta.env.VITE_LAB === "true" &&
      new URLSearchParams(location.search).has("labStore");
    if (isLabStore) return;
    if (hasSessionLanded(s.user.id)) return;
    const landing = resolveLandingPath(s.user);
    if (landing.path !== "/") {
      navigate(landing.path, { replace: true });
    }
  }, [s.auth.pending, s.user, location.search, navigate]);

  return <HomePage />;
}

function AppRoutes() {
  const s = useShop();
  return (
    <>
      <RecoveryBanner />
      {s.notice && (
        <div className="app-notice" role="status">
          {s.notice}
          <button aria-label="关闭提示" onClick={() => s.setNotice("")}>
            ×
          </button>
        </div>
      )}
      <Suspense fallback={<div className="skeleton" />}>
        <Routes>
          <Route path="welcome" element={<WelcomePage />} />
          <Route element={<ConsumerLayout />}>
            <Route index element={<HomeWithPortalRedirect />} />
            <Route path="store/:storeId" element={<StorePage />} />
            <Route element={<Guard />}>
              <Route path="checkout" element={<CheckoutPage />} />
              <Route path="orders" element={<OrdersPage />} />
              <Route path="orders/:orderId" element={<OrderDetailPage />} />
              <Route path="assistant" element={<AssistantPage />} />
              {["account", "wallet", "profile"].map((p) => (
                <Route key={p} path={p} element={<AccountPage />} />
              ))}
            </Route>
          </Route>
          <Route element={<Guard portal="merchant" />}>
            <Route path="merchant" element={<MerchantLayout />}>
              <Route index element={<Navigate to="overview" replace />} />
              <Route path=":tab" element={<MerchantPage />} />
            </Route>
          </Route>
          <Route element={<Guard portal="rider" />}>
            <Route path="rider" element={<RiderLayout />}>
              <Route index element={<RiderPage />} />
              <Route path="*" element={<RiderPage />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      {s.sheet === "auth" && (
        <AuthDialog
          pending={s.auth.pending}
          onClose={() => s.setSheet(null)}
          onComplete={(user, notice, intent) => {
            if (intent === "merchant" && user.role !== "MERCHANT") {
              s.auth.complete(user, notice);
              s.setSheet("onboard");
              return;
            }
            const target = resolveLandingPath(user, intent);
            s.setSheet(null);
            s.auth.complete(user, notice);
            if (target.path !== window.location.pathname) {
              s.navigate(target.path, { replace: true });
            }
          }}
        />
      )}
      {s.sheet === "onboard" && s.user && (
        <MerchantOnboarding
          onClose={() => s.setSheet(null)}
          onComplete={(user, msg) => {
            rememberPortal(user.id, "merchant");
            s.auth.complete(user, msg);
            s.setSheet(null);
            s.navigate("/merchant/catalog");
          }}
        />
      )}
    </>
  );
}

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            minHeight: "100dvh",
            display: "grid",
            placeItems: "center",
            padding: 24,
            background: "#faf9f7",
            color: "#1c1917",
          }}
        >
          <div
            style={{
              maxWidth: 420,
              background: "#fff",
              border: "1px solid #e7e5e4",
              borderRadius: 18,
              padding: 24,
              textAlign: "center",
            }}
          >
            <h2 style={{ margin: "0 0 8px", fontSize: 19 }}>页面加载遇到一点状况</h2>
            <p style={{ margin: "0 0 16px", color: "#57534e", fontSize: 13 }}>
              {this.state.error.message || "资源更新后需要重新加载页面"}
            </p>
            <button
              type="button"
              className="primary"
              onClick={() => window.location.reload()}
            >
              刷新页面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <AuthProvider>
        {(auth) => (
          <ShopProvider auth={auth} key={auth.epoch}>
            <AppRoutes />
          </ShopProvider>
        )}
      </AuthProvider>
    </AppErrorBoundary>
  );
}
