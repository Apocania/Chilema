import { useCallback, useState } from "react";
import Dialog from "@/components/ui/AuthDialogFrame";
import { authenticationResult, StoreFields } from "@/features/auth/AuthDialog";
import type { User } from "@/types";

export default function MerchantOnboarding({
  onClose,
  onComplete,
}: {
  onClose: () => void;
  onComplete: (user: User, notice: string) => void;
}) {
  const [store, setStore] = useState({
    storeName: "",
    category: "家常菜",
    description: "",
  });
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);
  return (
    <Dialog title="开通我的店铺" onClose={close}>
      <p className="muted">
        继续使用当前账号，订单、钱包、会话和偏好都会保留。开店不会再次发放开户余额；成功后其他设备需要重新登录。
      </p>
      <form
        className="login-form auth-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setError("");
          void authenticationResult("/me/merchant-onboarding", {
            ...store,
            currentPassword: password,
          })
            .then((user) =>
              onComplete(user, "店铺已开通，原有订单和偏好已保留"),
            )
            .catch((e) =>
              setError(e instanceof Error ? e.message : "开店未完成，请重试"),
            )
            .finally(() => {
              setPassword("");
              setBusy(false);
            });
        }}
      >
        <StoreFields value={store} onChange={setStore} />
        <label>
          当前密码
          <input
            required
            type="password"
            autoComplete="current-password"
            maxLength={100}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <button className="primary full" disabled={busy}>
          {busy ? "正在开通…" : "确认开通店铺"}
        </button>
      </form>
    </Dialog>
  );
}
