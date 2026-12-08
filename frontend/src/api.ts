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
let identityVersion = 0;
let identityRequests = new AbortController();
let operationOwner: number | undefined;
export function resetIdentityRequests(userId?: number) {
  identityVersion++;
  identityRequests.abort();
  identityRequests = new AbortController();
  operationOwner = userId;
  csrf = undefined;
}
function identityChanged(mutation: boolean) {
  return new ApiError(
    "AUTH_CHANGED",
    "登录身份已变化，请在当前账号下继续",
    0,
    mutation,
  );
}
export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const version = identityVersion;
  const identitySignal = identityRequests.signal;
  const headers = new Headers(options.headers);
  if (options.body) headers.set("Content-Type", "application/json");
  const method = (options.method ?? "GET").toUpperCase();
  const mutation = !["GET", "HEAD", "OPTIONS"].includes(method);
  if (mutation) {
    csrf ??= fetch("/api/v1/auth/csrf", {
      credentials: "same-origin",
      signal: AbortSignal.any([identitySignal, AbortSignal.timeout(20000)]),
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
      if (version !== identityVersion) throw identityChanged(mutation);
      throw new ApiError("CONNECTION_FAILED", "暂时无法连接服务，请稍后重试");
    }
  }
  let response: Response;
  if (version !== identityVersion) throw identityChanged(mutation);
  try {
    response = await fetch("/api/v1" + path, {
      ...options,
      method,
      headers,
      credentials: "same-origin",
      signal: AbortSignal.any([
        identitySignal,
        AbortSignal.timeout(20000),
        ...(options.signal ? [options.signal] : []),
      ]),
    });
  } catch (error) {
    if (version !== identityVersion) throw identityChanged(mutation);
    if (options.signal?.aborted && !mutation) throw error;
    throw new ApiError(
      "RESULT_UNKNOWN",
      !mutation
        ? "无法连接服务，请检查服务是否启动"
        : "请求结果暂未明确，请查询状态或使用同一请求重试",
      0,
      mutation,
    );
  }
  if (version !== identityVersion) throw identityChanged(mutation);
  if (!response.ok) {
    let value: {
      code?: string;
      message?: string;
      details?: Record<string, unknown>;
    } = {};
    try {
      value = await response.json();
    } catch {}
    if (version !== identityVersion) throw identityChanged(mutation);
    if (response.status === 403) csrf = undefined;
    if (
      value.code === "UNAUTHENTICATED" &&
      !path.startsWith("/auth/") &&
      typeof window !== "undefined"
    )
      window.dispatchEvent(new Event("chilema:session-expired"));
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
    (path.startsWith("/auth/") ||
      path === "/me/merchant-onboarding" ||
      path === "/me/rider-onboarding")
  )
    csrf = undefined;
  try {
    const value = await response.json();
    if (version !== identityVersion) throw identityChanged(mutation);
    return value;
  } catch (error) {
    if (version !== identityVersion) throw identityChanged(mutation);
    if (error instanceof ApiError) throw error;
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
const recoveryKey = (userId: number) => `chilema.pending-operation:${userId}`;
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
export function pendingOperation(
  userId = operationOwner,
): PendingOperation | null {
  try {
    const legacy = JSON.parse(
      sessionStorage.getItem("chilema.pending-operation") ?? "null",
    ) as PendingOperation | null;
    if (legacy && Number.isSafeInteger(legacy.userId)) {
      sessionStorage.setItem(
        recoveryKey(legacy.userId),
        JSON.stringify(legacy),
      );
      sessionStorage.removeItem("chilema.pending-operation");
    }
    if (userId === undefined) return null;
    const value = JSON.parse(
      sessionStorage.getItem(recoveryKey(userId)) ?? "null",
    ) as PendingOperation | null;
    return value?.userId === userId ? value : null;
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
  if (operationOwner !== undefined && operationOwner !== userId)
    throw identityChanged(false);
  operationOwner = userId;
  const pending = pendingOperation(userId);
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
    recoveryKey(userId),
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
    sessionStorage.removeItem(recoveryKey(userId));
    return result;
  } catch (error) {
    if (
      operationOwner !== userId ||
      (error instanceof ApiError && error.code === "AUTH_CHANGED")
    )
      throw error;
    if (error instanceof ApiError && error.uncertain) {
      try {
        const result = confirmedOrder(
          await api<T>(`/operations/${operation}/by-key/${key}`),
        );
        sessionStorage.removeItem(recoveryKey(userId));
        return result;
      } catch {}
    } else sessionStorage.removeItem(recoveryKey(userId));
    throw error;
  }
}
export async function recoverOperation<T>(operation: PendingOperation) {
  if (operationOwner !== undefined && operationOwner !== operation.userId)
    throw identityChanged(false);
  try {
    const result = confirmedOrder(
      await api<T>(
        `/operations/${operation.operation}/by-key/${operation.key}`,
      ),
    );
    sessionStorage.removeItem(recoveryKey(operation.userId));
    return result;
  } catch (error) {
    if (error instanceof ApiError && error.code === "AUTH_CHANGED") throw error;
    if (operationOwner !== undefined && operationOwner !== operation.userId)
      throw identityChanged(false);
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
        sessionStorage.removeItem(recoveryKey(operation.userId));
        return result;
      } catch (retryError) {
        if (retryError instanceof ApiError && !retryError.uncertain)
          sessionStorage.removeItem(recoveryKey(operation.userId));
        throw retryError;
      }
    }
    throw error;
  }
}
export type RiderAction = "claim" | "release" | "pickup" | "deliver" | "issues";
export type RiderCommand = {
  userId: number;
  taskId: string;
  version: number;
  action: RiderAction;
  note?: string;
  key: string;
};
const resultStates: Record<RiderAction, string> = {
  claim: "ASSIGNED",
  release: "OPEN",
  pickup: "PICKED_UP",
  deliver: "DELIVERED",
  issues: "PICKED_UP",
};
const riderSlot = (id: number) => `chilema.delivery:${id}`;
export function pendingRiderAction(userId: number): RiderCommand | null {
  try {
    const saved = JSON.parse(
      sessionStorage.getItem(riderSlot(userId)) ?? "null",
    );
    return saved?.userId === userId ? saved : null;
  } catch {
    return null;
  }
}

export async function submitRiderAction(
  command: RiderCommand,
  recover = false,
) {
  const { userId, taskId, version, action, key, note } = command;
  const epoch = identityVersion;
  function verifyOwner() {
    if (operationOwner !== userId || identityVersion !== epoch)
      throw identityChanged(true);
  }
  verifyOwner();
  const previous = pendingRiderAction(userId);
  if (previous && previous.key !== key)
    throw new ApiError("PENDING_DELIVERY", "请先核实上次交接");
  sessionStorage.setItem(riderSlot(userId), JSON.stringify(command));
  const name = action === "issues" ? "ISSUE" : action.toUpperCase();
  type Receipt = {
    taskId: string;
    action: string;
    resultingVersion: number;
    resultingState: string;
  };
  try {
    let receipt: Receipt | undefined;
    if (recover) {
      try {
        receipt = await api<Receipt>(`/operations/RIDER_${name}/by-key/${key}`);
      } catch (error) {
        if (!(error instanceof ApiError && error.code === "OPERATION_UNKNOWN"))
          throw error;
      }
    }
    verifyOwner();
    if (!receipt)
      receipt = await api<Receipt>(`/rider/tasks/${taskId}/${action}`, {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({ expectedVersion: version, note }),
      });
    verifyOwner();
    if (
      receipt?.taskId !== taskId ||
      receipt.action !== name ||
      receipt.resultingVersion !== version + 1 ||
      receipt.resultingState !== resultStates[action]
    )
      throw new ApiError(
        "RESULT_UNKNOWN",
        "暂未收到完整交接回执，请查询结果",
        200,
        true,
      );
    sessionStorage.removeItem(riderSlot(userId));
    return receipt;
  } catch (error) {
    if (
      epoch === identityVersion &&
      operationOwner === userId &&
      error instanceof ApiError &&
      !error.uncertain &&
      error.status !== 401 &&
      error.code !== "AUTH_CHANGED" &&
      (!recover || error.status === 409 || error.code === "TASK_NOT_FOUND")
    )
      sessionStorage.removeItem(riderSlot(userId));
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
