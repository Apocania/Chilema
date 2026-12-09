import { useState } from "react";
import { Bike } from "lucide-react";
import { authenticationResult } from "@/features/auth/AuthDialog";
import type { User } from "@/types";
export function RiderOnboarding({
  user,
  onComplete,
}: {
  user: User;
  onComplete: (user: User, notice: string) => void;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <section className="rider-workspace">
      <h1>
        <Bike aria-hidden="true" />
        开通骑手
      </h1>
      <form
        className="rider-card"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            const updated = await authenticationResult(
              "/me/rider-onboarding",
              { currentPassword: password },
              user.username,
            );
            onComplete(updated, "已开通骑手工作台");
          } catch (e) {
            setError(e instanceof Error ? e.message : "骑手开通失败");
          } finally {
            setBusy(false);
            setPassword("");
          }
        }}
      >
        <p>使用当前账号领取门店配送任务。开通后可随时开始或暂停接单。</p>
        <label>
          当前密码
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          确认开通骑手
        </button>
      </form>
    </section>
  );
}
