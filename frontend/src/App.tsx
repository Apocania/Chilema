import { lazy, Suspense } from "react";
import { Routes, Route, Navigate, Outlet } from "react-router";
import { AuthProvider } from "@/features/auth/AuthProvider";
import AuthDialog from "@/features/auth/AuthDialog";
import { ShopProvider, useShop } from "@/features/cart/ShopContext";
import { RecoveryBanner } from "@/components/common/RecoveryBanner";
import ConsumerLayout from "@/layouts/ConsumerLayout";
import MerchantLayout from "@/layouts/MerchantLayout";
import RiderLayout from "@/layouts/RiderLayout";
import HomePage from "@/pages/HomePage";
import StorePage from "@/pages/StorePage";
const CheckoutPage = lazy(() => import("@/pages/CheckoutPage"));
const OrdersPage = lazy(() => import("@/pages/OrdersPage"));
const OrderDetailPage = lazy(() => import("@/pages/OrderDetailPage"));
const AccountPage = lazy(() => import("@/pages/AccountPage"));
const AssistantPage = lazy(() => import("@/pages/AssistantPage"));
const MerchantPage = lazy(() => import("@/pages/MerchantPage"));
const RiderPage = lazy(() => import("@/pages/RiderPage"));
function Guard({ merchant = false }: { merchant?: boolean }) {
  const s = useShop();
  if (s.auth.pending) return <div className="skeleton" />;
  if (!s.user)
    return (
      <AuthDialog
        onComplete={s.auth.complete}
        onClose={() => s.navigate("/")}
      />
    );
  if (merchant && s.user.role !== "MERCHANT")
    return <Navigate to="/" replace />;
  return <Outlet />;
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
          <Route element={<ConsumerLayout />}>
            <Route index element={<HomePage />} />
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
          <Route element={<Guard merchant />}>
            <Route path="merchant" element={<MerchantLayout />}>
              <Route index element={<Navigate to="orders" replace />} />
              <Route path=":tab" element={<MerchantPage />} />
            </Route>
          </Route>
          <Route element={<Guard />}>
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
          onComplete={s.auth.complete}
        />
      )}
    </>
  );
}
export default function App() {
  return (
    <AuthProvider>
      {(auth) => (
        <ShopProvider auth={auth} key={auth.epoch}>
          <AppRoutes />
        </ShopProvider>
      )}
    </AuthProvider>
  );
}
