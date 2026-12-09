import { useCallback, useEffect, useState } from "react";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import Dialog from "@/components/ui/AuthDialogFrame";
import type { User } from "@/types";
import type { Portal } from "./portal";
import "@/styles/auth.css";

type StoreInput = { storeName: string; category: string; description: string };
export type AuthMode = "login" | "consumer" | "merchant" | "rider";

export function StoreFields({
  value,
  onChange,
}: {
  value: StoreInput;
  onChange: (value: StoreInput) => void;
}) {
  return (
    <fieldset className="auth-store-fields">
      <legend>你的新店铺</legend>
      <label>
        店铺名称
        <input
          required
          maxLength={100}
          value={value.storeName}
          onChange={(e) => onChange({ ...value, storeName: e.target.value })}
        />
      </label>
      <label>
        店铺类目
        <select
          aria-label="店铺类目"
          value={value.category}
          onChange={(e) => onChange({ ...value, category: e.target.value })}
        >
          {["家常菜", "轻食", "面食", "饮品"].map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <label className="auth-wide">
        店铺简介
        <textarea
          required
          maxLength={240}
          value={value.description}
          onChange={(e) => onChange({ ...value, description: e.target.value })}
        />
      </label>
      <p className="muted auth-wide">
        新店默认休息，使用商家接单。初始配送 ¥3、包装 ¥2/件、起送
        ¥0、无满减、预计 25 分钟；均可在店铺设置调整。添加菜品后可开启营业。
      </p>
    </fieldset>
  );
}

export async function authenticationResult(
  path: string,
  body: object,
  expectedUsername?: string,
): Promise<User> {
  try {
    return await api<User>(path, {
      method: "POST",
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.uncertain &&
      error.code !== "AUTH_CHANGED"
    ) {
      try {
        const user = await api<User>("/auth/session");
        if (
          user &&
          (!expectedUsername ||
            user.username === expectedUsername.trim().toLowerCase()) &&
          (path !== "/me/merchant-onboarding" || user.role === "MERCHANT") &&
          (path !== "/me/rider-onboarding" &&
          path !== "/auth/rider-registrations"
            ? true
            : user.canDeliver === true)
        )
          return user;
      } catch (verificationError) {
        if (
          (path === "/me/merchant-onboarding" ||
            path === "/me/rider-onboarding") &&
          verificationError instanceof ApiError &&
          verificationError.status === 401
        )
          window.dispatchEvent(new Event("chilema:session-expired"));
      }
      throw new ApiError(
        "AUTH_RESULT_UNKNOWN",
        path === "/me/rider-onboarding" || path === "/auth/rider-registrations"
          ? "骑手开通结果待确认，请重新登录并查看骑手工作台"
          : path === "/me/merchant-onboarding"
            ? "开店结果待确认，请重新登录后查看商家工作台；再次开通不会重复创建店铺"
            : path === "/auth/sessions"
              ? "登录结果待确认，请重新输入密码登录；暂未确认身份前不会展示私有内容"
              : "提交结果待确认，请用刚填写的账号密码登录查看；注册不会重复发放余额",
      );
    }
    throw error;
  }
}

export function AuthForm({
  defaultMode = "login",
  intent,
  allowedModes = ["login", "consumer", "merchant", "rider"],
  onComplete,
  pending = false,
  onModeChange,
}: {
  defaultMode?: AuthMode;
  intent?: Portal;
  allowedModes?: AuthMode[];
  onComplete: (user: User, notice: string, targetIntent?: Portal) => void;
  pending?: boolean;
  onModeChange?: (mode: AuthMode) => void;
}) {
  const [mode, setMode] = useState<AuthMode>(defaultMode);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [store, setStore] = useState<StoreInput>({
    storeName: "",
    category: "家常菜",
    description: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setMode(defaultMode);
    setPassword("");
    setConfirm("");
    setError("");
  }, [defaultMode]);

  function choose(next: AuthMode) {
    setMode(next);
    setPassword("");
    setConfirm("");
    setError("");
    onModeChange?.(next);
  }

  async function submit() {
    if (busy || pending) return;
    setError("");
    if (mode !== "login" && password !== confirm) {
      setError("两次输入的密码不一致");
      return;
    }
    if (
      mode !== "login" &&
      (Array.from(password).length < 8 ||
        Array.from(password).length > 64 ||
        new TextEncoder().encode(password).length > 72)
    ) {
      setError("密码须为 8–64 个字符；较长的中文或表情密码请缩短后重试");
      return;
    }
    setBusy(true);
    try {
      const body =
        mode === "login"
          ? { username, password }
          : {
              username,
              displayName,
              password,
              ...(mode === "merchant" ? store : {}),
            };
      const endpoint =
        mode === "login"
          ? "/auth/sessions"
          : mode === "merchant"
            ? "/auth/merchant-registrations"
            : mode === "rider"
              ? "/auth/rider-registrations"
              : "/auth/registrations";
      const user = await authenticationResult(endpoint, body, username);
      const nextIntent: Portal | undefined =
        mode === "merchant"
          ? "merchant"
          : mode === "rider"
            ? "rider"
            : mode === "consumer"
              ? "consumer"
              : intent;
      const notice =
        mode === "login"
          ? "登录成功"
          : mode === "merchant"
            ? "店铺已创建，请先添加菜品并开启营业"
            : mode === "rider"
              ? "骑手账号已开通，随时可开启接单"
              : "注册成功，¥500 模拟余额已到账";
      onComplete(user, notice, nextIntent);
    } catch (e) {
      setError(e instanceof Error ? e.message : "提交未完成，请重试");
    } finally {
      setPassword("");
      setConfirm("");
      setBusy(false);
    }
  }

  const tabMeta: Record<AuthMode, string> = {
    login: "登录",
    consumer: "食客注册",
    merchant: "商家开店",
    rider: "骑手注册",
  };

  const demoAccounts =
    intent === "merchant"
      ? ["merchant1", "merchant2"]
      : intent === "consumer"
        ? ["demo", "demo2"]
        : ["demo", "demo2", "merchant1", "merchant2"];

  const submitLabel =
    mode === "login"
      ? intent === "merchant"
        ? "登录并进入商家主页"
        : intent === "rider"
          ? "登录并进入骑手主页"
          : "开始点餐"
      : mode === "merchant"
        ? "注册并创建店铺"
        : mode === "rider"
          ? "一步注册成为骑手"
          : "注册并开始点餐";

  return (
    <>
      {allowedModes.length > 1 && (
        <div className="auth-tabs">
          {allowedModes.map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              disabled={busy}
              onClick={() => choose(id)}
            >
              {tabMeta[id]}
            </button>
          ))}
        </div>
      )}
      <p className="muted">
        {mode === "login"
          ? intent === "merchant"
            ? "登录后自动直达你的商家经营主页，管理订单与菜单。"
            : intent === "rider"
              ? "登录后直达骑手配送主页；普通账号也可一键开通骑手。"
              : "登录你的账号，系统将自动进入对应身份主页。"
          : mode === "rider"
            ? "一步创建账号并开通骑手资格，同步获赠 ¥500 模拟点餐余额。"
            : "每个新账号获得一次 ¥500 模拟余额，食客、商家与骑手身份共用账号。"}
      </p>
      <form
        className="login-form auth-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label>
          账号
          <input
            autoComplete="username"
            required
            minLength={mode === "login" ? undefined : 4}
            maxLength={mode === "login" ? 64 : 32}
            pattern={mode === "login" ? undefined : "[A-Za-z0-9_]{4,32}"}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={
              mode === "login" ? "请输入账号" : "4–32 位字母、数字或下划线"
            }
          />
        </label>
        {mode !== "login" && (
          <label>
            昵称
            <input
              autoComplete="nickname"
              required
              maxLength={32}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={mode === "rider" ? "例如：极速小哥" : "例如：小禾"}
            />
          </label>
        )}
        <label>
          密码
          <input
            type="password"
            autoComplete={
              mode === "login" ? "current-password" : "new-password"
            }
            required
            maxLength={mode === "login" ? 100 : 128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {mode !== "login" && (
          <label>
            确认密码
            <input
              type="password"
              autoComplete="new-password"
              required
              maxLength={128}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </label>
        )}
        {mode === "merchant" && (
          <StoreFields value={store} onChange={setStore} />
        )}
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <button className="primary full" disabled={busy || pending}>
          {busy ? (
            <LoaderCircle className="spin" size={18} />
          ) : (
            <>
              {submitLabel}
              <ArrowRight size={17} />
            </>
          )}
        </button>
      </form>
      {mode === "login" && (
        <details className="auth-demo" open={intent === "merchant"}>
          <summary>使用项目演示账号</summary>
          <p className="muted">
            默认密码 chilema123 · 本机修改过时以实际密码为准
          </p>
          <div className="demo-merchant-quick">
            {demoAccounts.map((name) => (
              <button
                key={name}
                type="button"
                disabled={busy}
                onClick={() => {
                  setUsername(name);
                  setPassword("chilema123");
                }}
              >
                {name === "merchant1"
                  ? "merchant1（一碗好饭 · 商家）"
                  : name === "merchant2"
                    ? "merchant2（青禾轻食 · 商家）"
                    : name}
              </button>
            ))}
          </div>
        </details>
      )}
    </>
  );
}

export default function AuthDialog({
  onClose,
  onComplete,
  pending = false,
  defaultMode = "login",
  intent,
}: {
  onClose: () => void;
  onComplete: (user: User, notice: string, targetIntent?: Portal) => void;
  pending?: boolean;
  defaultMode?: AuthMode;
  intent?: Portal;
}) {
  const [mode, setMode] = useState<AuthMode>(defaultMode);
  const close = useCallback(() => {
    onClose();
  }, [onClose]);

  const title =
    mode === "login"
      ? intent === "merchant"
        ? "登录商家主页"
        : intent === "rider"
          ? "登录骑手主页"
          : "欢迎来，好好吃饭。"
      : mode === "merchant"
        ? "注册商家账号"
        : mode === "rider"
          ? "一步注册成为骑手"
          : "注册新账号";

  return (
    <Dialog title={title} onClose={close}>
      <AuthForm
        defaultMode={defaultMode}
        intent={intent}
        onModeChange={setMode}
        onComplete={onComplete}
        pending={pending}
      />
    </Dialog>
  );
}
