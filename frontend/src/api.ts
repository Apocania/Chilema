export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 0,
    public uncertain = false,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
let csrf: Promise<{ token: string; headerName: string }> | undefined;
export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body) headers.set("Content-Type", "application/json");
  const method = (options.method ?? "GET").toUpperCase();
  const mutation = !["GET", "HEAD", "OPTIONS"].includes(method);
  if (mutation) {
    csrf ??= fetch("/api/v1/auth/csrf", {
      credentials: "same-origin",
      signal: AbortSignal.timeout(20000),
    })
      .then(async (r) => {
        if (!r.ok) throw new Error("CSRF initialization failed");
        const value = await r.json();
        if (
          !value ||
          typeof value.token !== "string" ||
          value.token.length === 0 ||
          value.headerName !== "X-XSRF-TOKEN"
        )
          throw new Error("Invalid CSRF response");
        return value as { token: string; headerName: string };
      })
      .catch((e) => {
        csrf = undefined;
        throw e;
      });
    try {
      const value = await csrf;
      headers.set(value.headerName, value.token);
    } catch {
      throw new ApiError("CONNECTION_FAILED", "暂时无法连接服务，请稍后重试");
    }
  }
  let response: Response;
  try {
    response = await fetch("/api/v1" + path, {
      ...options,
      method,
      headers,
      credentials: "same-origin",
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new ApiError(
      "RESULT_UNKNOWN",
      !mutation
        ? "无法连接服务，请检查服务是否启动"
        : "请求结果暂未明确，请查询状态或使用同一请求重试",
      0,
      mutation,
    );
  }
  if (!response.ok) {
    let value: {
      code?: string;
      message?: string;
      details?: Record<string, unknown>;
    } = {};
    try {
      value = await response.json();
    } catch {}
    if (response.status === 403) csrf = undefined;
    throw new ApiError(
      value.code ?? "SERVER_ERROR",
      value.message ?? "服务暂时不可用，请稍后重试",
      response.status,
      mutation && response.status >= 500,
      value.details ?? {},
    );
  }
  if (
    mutation &&
    (path === "/auth/sessions" || path === "/auth/sessions/current")
  )
    csrf = undefined;
  try {
    return await response.json();
  } catch {
    // A 2xx header does not prove the client received the committed business result.
    throw new ApiError(
      "RESULT_UNKNOWN",
      mutation
        ? "服务已响应，但结果未能完整读取，请先查询状态"
        : "服务响应不完整，请稍后重试",
      response.status,
      mutation,
    );
  }
}
export type PendingOperation = {
  userId: number;
  operation: string;
  key: string;
  subject: string;
  path: string;
  body?: object;
};
const recoveryKey = "chilema.pending-operation";
function confirmedOrder<T>(result: T): T {
  const row = result as Record<string, unknown> | null;
  if (
    !row ||
    typeof row !== "object" ||
    typeof row.id !== "string" ||
    row.id.length === 0 ||
    !["PENDING", "PAID", "CLOSED", "REFUNDED"].includes(
      String(row.paymentState),
    )
  )
    throw new ApiError(
      "RESULT_UNKNOWN",
      "服务返回的订单结果不完整，请先查询状态",
      200,
      true,
    );
  return result;
}
export function pendingOperation(): PendingOperation | null {
  try {
    return JSON.parse(sessionStorage.getItem(recoveryKey) ?? "null");
  } catch {
    return null;
  }
}
export async function transaction<T>(
  userId: number,
  operation: string,
  path: string,
  subject: string,
  body?: object,
): Promise<T> {
  const pending = pendingOperation();
  if (
    pending &&
    pending.userId === userId &&
    (pending.operation !== operation || pending.subject !== subject)
  )
    throw new ApiError(
      "RESOLVE_PREVIOUS_OPERATION",
      "请先查询上次操作结果，再提交新的交易",
    );
  const keyName = `chilema.operation:${userId}:${operation}:${subject}`;
  let key = sessionStorage.getItem(keyName);
  if (!key) {
    key = crypto.randomUUID();
    sessionStorage.setItem(keyName, key);
  }
  sessionStorage.setItem(
    recoveryKey,
    JSON.stringify({ userId, operation, key, subject, path, body }),
  );
  try {
    const result = confirmedOrder(
      await api<T>(path, {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
    sessionStorage.removeItem(recoveryKey);
    return result;
  } catch (error) {
    if (error instanceof ApiError && error.uncertain) {
      try {
        const result = confirmedOrder(
          await api<T>(`/operations/${operation}/by-key/${key}`),
        );
        sessionStorage.removeItem(recoveryKey);
        return result;
      } catch {}
    } else sessionStorage.removeItem(recoveryKey);
    throw error;
  }
}
export async function recoverOperation<T>(operation: PendingOperation) {
  try {
    const result = confirmedOrder(
      await api<T>(
        `/operations/${operation.operation}/by-key/${operation.key}`,
      ),
    );
    sessionStorage.removeItem(recoveryKey);
    return result;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && operation.path) {
      // Reuse the exact original request and key after querying; an in-flight commit remains idempotent.
      try {
        const result = confirmedOrder(
          await api<T>(operation.path, {
            method: "POST",
            headers: { "Idempotency-Key": operation.key },
            body: operation.body ? JSON.stringify(operation.body) : undefined,
          }),
        );
        sessionStorage.removeItem(recoveryKey);
        return result;
      } catch (retryError) {
        if (retryError instanceof ApiError && !retryError.uncertain)
          sessionStorage.removeItem(recoveryKey);
        throw retryError;
      }
    }
    throw error;
  }
}
export const money = (fen: number) =>
  new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    minimumFractionDigits: fen % 100 === 0 ? 0 : 2,
  }).format(fen / 100);
export const timestamp = (value: string) =>
  new Date(value).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
