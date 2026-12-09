import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, resetIdentityRequests } from "@/lib/api";
import type { User } from "@/types";

export type AuthState = {
  user?: User;
  epoch: number;
  notice: string;
  pending: boolean;
  complete: (user: User, notice: string) => void;
  logout: () => Promise<void>;
  check: () => Promise<void>;
};
type State = {
  user?: User;
  epoch: number;
  notice: string;
  phase: "ready" | "checking" | "logout-unknown";
};

export function AuthProvider({
  children,
}: {
  children: (auth: AuthState) => ReactNode;
}) {
  const qc = useQueryClient();
  const [state, setState] = useState<State>({
    epoch: 0,
    notice: "",
    phase: "checking",
  });
  const owner = useRef<User | undefined>(undefined);
  const serial = useRef(0);
  const channel = useRef<BroadcastChannel | null>(null);
  const replace = useCallback(
    (
      user: User | undefined,
      notice: string,
      phase: State["phase"] = "ready",
    ) => {
      resetIdentityRequests(user?.id);
      void qc.cancelQueries();
      qc.clear();
      owner.current = user;
      setState((previous) => ({
        user,
        notice,
        phase,
        epoch: previous.epoch + 1,
      }));
    },
    [qc],
  );

  const check = useCallback(
    async (hide = false) => {
      const attempt = ++serial.current;
      const hadIdentity = Boolean(owner.current);
      if (hide) replace(undefined, "", "checking");
      try {
        const user = await api<User>("/auth/session");
        if (attempt !== serial.current) return;
        if (JSON.stringify(owner.current) !== JSON.stringify(user))
          replace(user, "");
        else setState((previous) => ({ ...previous, phase: "ready" }));
      } catch (error) {
        if (attempt !== serial.current) return;
        if (error instanceof ApiError && error.status === 401) {
          if (owner.current || hadIdentity)
            replace(undefined, "登录已过期，请重新登录");
          else setState((previous) => ({ ...previous, phase: "ready" }));
        } else replace(undefined, "暂时无法核实登录状态，请检查服务连接后重试");
      }
    },
    [replace],
  );

  const complete = useCallback(
    (user: User, notice: string) => {
      ++serial.current;
      replace(user, notice);
      channel.current?.postMessage("changed");
    },
    [replace],
  );

  const logout = useCallback(async () => {
    const attempt = ++serial.current;
    replace(undefined, "正在退出登录…", "checking");
    try {
      try {
        await api("/auth/sessions/current", { method: "DELETE" });
      } catch (error) {
        // Logout is idempotent; refresh a stale CSRF token once.
        if (error instanceof ApiError && error.status === 403)
          await api("/auth/sessions/current", { method: "DELETE" });
        else throw error;
      }
    } catch {
      try {
        await api("/auth/session");
        if (attempt === serial.current)
          setState((previous) => ({
            ...previous,
            phase: "logout-unknown",
            notice: "退出状态待确认，请恢复连接后重试退出",
          }));
        return;
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 401)) {
          if (attempt === serial.current)
            setState((previous) => ({
              ...previous,
              phase: "logout-unknown",
              notice: "退出状态待确认，请恢复连接后重试退出",
            }));
          return;
        }
      }
    }
    if (attempt !== serial.current) return;
    setState((previous) => ({
      ...previous,
      phase: "ready",
      notice: "已退出登录",
    }));
    channel.current?.postMessage("changed");
  }, [replace]);

  useEffect(() => {
    const bc =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("chilema.auth")
        : null;
    channel.current = bc;
    if (bc)
      bc.onmessage = () => {
        void check(true);
      };
    const focus = () => {
      void check();
    };
    const expired = () => {
      void check(true);
    };
    window.addEventListener("focus", focus);
    window.addEventListener("chilema:session-expired", expired);
    void check(true);
    return () => {
      ++serial.current;
      bc?.close();
      channel.current = null;
      window.removeEventListener("focus", focus);
      window.removeEventListener("chilema:session-expired", expired);
    };
  }, [check]);

  return (
    <>
      {state.phase === "logout-unknown" && (
        <div className="auth-status" role="alert">
          {state.notice}
          <button onClick={() => void logout()}>重试退出</button>
        </div>
      )}
      {children({
        ...state,
        pending: state.phase === "checking",
        complete,
        logout,
        check: () => check(),
      })}
    </>
  );
}
