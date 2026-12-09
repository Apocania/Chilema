import { useState } from "react";
import { Bike, CircleCheck, Store, ShieldCheck, Radio } from "lucide-react";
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
    <section className="rider-onboarding">
      <div className="rider-intro">
        <h1>
          <span className="rider-mark">
            <Bike size={30} />
          </span>
          开通骑手
        </h1>
        <p>使用当前账号和钱包配送。自由开工或休息，每次专注一笔任务。</p>
        <ol className="rider-intro-steps">
          <li>
            <Radio />
            <b>开工接单</b>
            <span>在大厅选择待领任务</span>
          </li>
          <li>
            <Store />
            <b>到店取餐</b>
            <span>出示交接编号，核对餐品</span>
          </li>
          <li>
            <CircleCheck />
            <b>送达确认</b>
            <span>交付后计入配送记录</span>
          </li>
        </ol>
      </div>
      <form
        className="rider-enroll-card"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setError("");
          try {
            const updated = await authenticationResult(
              "/me/rider-onboarding",
              { currentPassword: password },
              user.username,
            );
            onComplete(updated, "已开通骑手工作台");
          } catch (error) {
            setError(error instanceof Error ? error.message : "骑手开通失败");
          } finally {
            setBusy(false);
            setPassword("");
          }
        }}
      >
        <h2>
          <ShieldCheck size={21} />
          验证身份
        </h2>
        <div className="rider-enroll-account">
          <span className="rider-avatar">{user.displayName.slice(0, 1)}</span>
          <div>
            <strong>{user.displayName}</strong>
            <small>{user.username}</small>
          </div>
        </div>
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
        {error && (
          <p className="rider-error-text" role="alert">
            {error}
          </p>
        )}
        <button className="rider-btn rider-primary" disabled={busy}>
          确认开通骑手
        </button>
      </form>
    </section>
  );
}
