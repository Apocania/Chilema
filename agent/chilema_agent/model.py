"""Two explicit wire adapters. Provider errors never expose response bodies or credentials."""
from __future__ import annotations

import asyncio
import json
import secrets
from dataclasses import dataclass
from typing import Any, Literal, Callable, Awaitable

import httpx
from pydantic import BaseModel, ConfigDict, Field, field_validator


class ModelConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = 0
    enabled: bool = True
    protocol: Literal["responses", "chat_completions"]
    baseUrl: str
    model: str
    credentialRef: str = Field(default="", max_length=64)
    requestTimeout: int = Field(default=45, ge=5, le=120)
    maxOutputTokens: int = Field(default=2048, ge=256, le=16384)
    maxTurns: int = Field(default=8, ge=1, le=20)
    maxTools: int = Field(default=16, ge=1, le=40)
    taskTimeout: int = Field(default=120, ge=15, le=300)

    @field_validator("baseUrl")
    @classmethod
    def secure_provider(cls, value):
        from .credentials import provider_url
        return provider_url(value)


class ModelFailure(Exception):
    def __init__(self, code: str, message: str, retryable: bool = False):
        super().__init__(message)
        self.code, self.retryable = code, retryable


@dataclass
class Reply:
    text: str
    calls: list[dict[str, Any]]
    append: list[dict[str, Any]]
    usage: dict[str, Any]


class ModelClient:
    def __init__(self, config: ModelConfig):
        self.config = config

    async def complete(self, state: list[dict], tools: list[dict], instructions: str,
                       required: bool = False, on_delta: Callable[[str], Awaitable[None]] | None = None) -> Reply:
        c = self.config
        if c.protocol == "responses":
            path = "/responses"
            body = {"model": c.model, "instructions": instructions, "input": state,
                    "tools": tools, "tool_choice": "required" if required else "auto",
                    "parallel_tool_calls": False, "max_output_tokens": c.maxOutputTokens,
                    "store": False, "include": ["reasoning.encrypted_content"]}
        else:
            path = "/chat/completions"
            body = {"model": c.model, "messages": [{"role": "system", "content": instructions}, *state],
                    "tools": [{"type": "function", "function": {k: v for k, v in t.items() if k != "type"}}
                              for t in tools],
                    "tool_choice": "required" if required else "auto",
                    "parallel_tool_calls": False, "max_completion_tokens": c.maxOutputTokens}
        headers = {"Content-Type": "application/json"}
        if on_delta is not None:
            body["stream"] = True
        async with httpx.AsyncClient(timeout=c.requestTimeout, follow_redirects=False) as client:
            for attempt in range(3):
                try:
                    from .credentials import vault
                    key = vault.resolve(c.credentialRef, c.baseUrl)
                    if key:
                        headers["Authorization"] = "Bearer " + key
                    del key
                    response = await self._send(client, path, headers, body, on_delta)
                    # The compatibility retry uses the same bounded transport-failure path.
                    if response.status_code == 400 and c.protocol == "chat_completions" and "max_completion_tokens" in body:
                        try:
                            error = response.json().get("error", {})
                            unsupported = error.get("param") == "max_completion_tokens" or (
                                "max_completion_tokens" in str(error.get("message", ""))
                                and any(w in str(error.get("message", "")).lower() for w in ("unsupported", "unknown", "not support")))
                        except (ValueError, AttributeError):
                            unsupported = False
                        if unsupported:
                            body["max_tokens"] = body.pop("max_completion_tokens")
                            response = await self._send(client, path, headers, body, on_delta)
                except (httpx.TimeoutException, httpx.TransportError):
                    if attempt < 2:
                        await asyncio.sleep(0.5 * 2 ** attempt)
                        continue
                    raise ModelFailure("MODEL_CONNECTION_FAILED", "模型连接超时或不可达，请稍后重试", True) from None
                finally:
                    headers.pop("Authorization", None)
                if response.status_code in (429, 500, 502, 503, 504) and attempt < 2:
                    retry_after = response.headers.get("Retry-After", "")
                    delay = min(float(retry_after), 5) if retry_after.isdigit() else 0.5 * 2 ** attempt
                    await asyncio.sleep(delay)
                    continue
                if response.status_code >= 400:
                    code, text = {
                        401: ("MODEL_AUTH_FAILED", "模型认证失败，请检查 API Key"),
                        403: ("MODEL_ACCESS_DENIED", "模型服务拒绝访问，请检查账号权限"),
                        404: ("MODEL_NOT_FOUND", "模型或 API 路径不存在，请检查协议、地址和模型名称"),
                        429: ("MODEL_RATE_LIMITED", "模型请求频率或额度受限，请稍后重试"),
                    }.get(response.status_code, ("MODEL_REQUEST_FAILED", "模型请求失败，请检查协议和模型能力"))
                    raise ModelFailure(code, text, response.status_code == 429 or response.status_code >= 500)
                try:
                    data = response.json()
                    return self._reply(data)
                except (ValueError, KeyError, TypeError, IndexError, AttributeError):
                    raise ModelFailure("MODEL_INVALID_RESPONSE", "模型响应不完整或不符合所选协议") from None
        raise ModelFailure("MODEL_UNAVAILABLE", "模型服务暂时不可用", True)

    async def _send(self, client, path, headers, body, on_delta):
        url = self.config.baseUrl.rstrip("/") + path
        if on_delta is None:
            return await client.post(url, headers=headers, json=body)
        await on_delta("")
        response = await client.send(client.build_request("POST", url, headers=headers, json=body), stream=True)
        if response.status_code >= 400 or "text/event-stream" not in response.headers.get("content-type", ""):
            await response.aread()
            return response
        try:
            return httpx.Response(200, json=await self._collect_stream(response, on_delta))
        finally:
            await response.aclose()

    async def _collect_stream(self, response, on_delta):
        text, reasoning, calls, usage = "", "", {}, {}
        finished, completed = None, None
        try:
            async for line in response.aiter_lines():
                if not line.startswith("data:"):
                    continue
                raw = line[5:].strip()
                if raw == "[DONE]":
                    break
                event = json.loads(raw)
                if self.config.protocol == "responses":
                    kind = event.get("type")
                    if kind == "response.output_text.delta":
                        delta = event.get("delta", "")
                        text += delta
                        await on_delta(delta)
                    elif kind == "response.completed":
                        completed = event["response"]
                    elif kind in ("response.failed", "response.incomplete", "error"):
                        raise ModelFailure("MODEL_STREAM_INCOMPLETE", "模型响应未完整结束，请重试")
                else:
                    usage = event.get("usage") or usage
                    for choice in event.get("choices", []):
                        if choice.get("index", 0) != 0:
                            continue
                        delta = choice.get("delta", {})
                        if delta.get("content"):
                            text += delta["content"]
                            await on_delta(delta["content"])
                        reasoning += delta.get("reasoning_content") or ""
                        for tool in delta.get("tool_calls") or []:
                            call = calls.setdefault(tool["index"], {"id": "", "type": "function", "function": {"name": "", "arguments": ""}})
                            if tool.get("id"):
                                call["id"] += tool["id"]
                            function = tool.get("function") or {}
                            call["function"]["name"] += function.get("name") or ""
                            call["function"]["arguments"] += function.get("arguments") or ""
                        finished = choice.get("finish_reason") or finished
                if len(text) > 30000:
                    raise ModelFailure("MODEL_REPLY_TOO_LONG", "模型回复超过本次长度上限")
        except (ValueError, KeyError, TypeError, AttributeError):
            raise ModelFailure("MODEL_STREAM_INVALID", "模型流式响应结构无效，请检查协议") from None
        if self.config.protocol == "responses":
            if completed is None:
                raise ModelFailure("MODEL_STREAM_INCOMPLETE", "模型响应中断，请重试")
            return completed
        if finished is None:
            raise ModelFailure("MODEL_STREAM_INCOMPLETE", "模型响应中断，请重试")
        message = {"role": "assistant", "content": text or None}
        if calls:
            message["tool_calls"] = [calls[index] for index in sorted(calls)]
        if reasoning:
            message["reasoning_content"] = reasoning
        return {"choices": [{"finish_reason": finished, "message": message}], "usage": usage}

    def _reply(self, data: dict) -> Reply:
        calls, text = [], []
        if self.config.protocol == "responses":
            output = data["output"]
            if not isinstance(output, list) or data.get("status") in ("failed", "incomplete"):
                raise ValueError()
            for item in output:
                if item.get("type") == "function_call":
                    calls.append({"id": item["call_id"], "name": item["name"], "arguments": item["arguments"]})
                elif item.get("type") == "message":
                    text.extend(p["text"] for p in item.get("content", []) if p.get("type") == "output_text")
            return Reply("".join(text), calls, output, data.get("usage", {}))
        choice = data["choices"][0]
        if choice.get("finish_reason") == "length":
            raise ValueError()
        raw = choice["message"]
        message = {k: v for k, v in raw.items() if k in ("role", "content", "tool_calls", "reasoning_content")}
        for item in message.get("tool_calls") or []:
            calls.append({"id": item["id"], "name": item["function"]["name"], "arguments": item["function"]["arguments"]})
        return Reply(message.get("content") or "", calls, [message], data.get("usage", {}))

    def tool_result(self, call_id: str, result: Any) -> dict:
        content = json.dumps(result, ensure_ascii=False)
        if self.config.protocol == "responses":
            return {"type": "function_call_output", "call_id": call_id, "output": content}
        return {"role": "tool", "tool_call_id": call_id, "content": content}


async def probe(config: ModelConfig) -> dict:
    client = ModelClient(config)
    nonce, proof = secrets.token_hex(8), secrets.token_hex(8)
    tools = [{"type": "function", "name": "check_connection", "description": "连接测试。必须使用用户提供的 nonce 调用一次。",
              "strict": True, "parameters": {"type": "object", "properties": {"nonce": {"type": "string"}},
                                               "required": ["nonce"], "additionalProperties": False}}]
    state = [{"role": "user", "content": f"调用 check_connection，nonce 为 {nonce}。收到工具结果后原样回复其中的 proof。"}]
    instructions = "你正在完成无业务副作用的工具调用能力测试。先调用工具，再使用其结果回答。"
    async with asyncio.timeout(config.requestTimeout * 2 + 5):
        reply = await client.complete(state, tools, instructions, required=True)
        if len(reply.calls) != 1 or reply.calls[0]["name"] != "check_connection":
            raise ModelFailure("MODEL_TOOLS_UNSUPPORTED", "模型未返回有效工具调用，请选择支持工具调用的模型")
        call = reply.calls[0]
        try:
            if json.loads(call["arguments"]) != {"nonce": nonce}:
                raise ValueError()
        except (ValueError, TypeError):
            raise ModelFailure("MODEL_TOOL_ARGUMENTS_INVALID", "模型工具参数未通过校验") from None
        state.extend(reply.append)
        state.append(client.tool_result(call["id"], {"proof": proof}))
        final = await client.complete(state, tools, instructions)
        if final.calls or proof not in final.text:
            raise ModelFailure("MODEL_TOOL_RESULT_INVALID", "模型未能正确使用工具返回结果")
    return {"ok": True, "message": "认证、工具调用、工具结果回传均通过"}
