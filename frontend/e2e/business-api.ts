import { expect, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
export async function write(
  request: APIRequestContext,
  method: "POST" | "PATCH",
  path: string,
  data: object,
) {
  const csrf = await (await request.get("/api/v1/auth/csrf")).json();
  const response = await request.fetch("/api/v1" + path, {
    method,
    data,
    headers: { [csrf.headerName]: csrf.token, "Idempotency-Key": randomUUID() },
  });
  expect(
    response.ok(),
    method + " " + path + " " + (await response.text()),
  ).toBeTruthy();
  return response.json();
}
