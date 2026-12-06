from __future__ import annotations

import asyncio
import os
import httpx


class JavaFailure(Exception):
    def __init__(self, status: int, result: dict):
        super().__init__(result.get("message", "业务服务暂时不可用"))
        self.status, self.result = status, result


class JavaToolClient:
    def __init__(self):
        self.base = os.environ.get("AGENT_API_URL", "http://127.0.0.1:8080") + "/internal/agent-worker"
        self.headers = {"X-Agent-Worker": os.environ.get("AGENT_WORKER_TOKEN", "")}

    async def request(self, path: str, body: dict):
        async with httpx.AsyncClient(timeout=15) as client:
            for attempt in range(3):
                try:
                    response = await client.post(self.base + path, headers=self.headers, json=body)
                    result = response.json()
                except (httpx.NetworkError, httpx.TimeoutException, ValueError):
                    if attempt < 2:
                        await asyncio.sleep(0.25 * 2 ** attempt)
                        continue
                    raise JavaFailure(503, {"code": "BUSINESS_UNAVAILABLE", "message": "业务服务暂时不可达", "retryable": True}) from None
                if response.status_code >= 400:
                    raise JavaFailure(response.status_code, result)
                return result

    async def execute(self, run_id: str, lease_version: int, step_id: str, name: str, arguments: object):
        # Identity, operation id and lease are supplied by the runner, never by model arguments.
        return await self.request("/runs/" + run_id + "/tools", {
            "leaseVersion": lease_version, "stepId": step_id, "name": name, "arguments": arguments})
