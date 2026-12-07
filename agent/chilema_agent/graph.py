"""Bounded orchestration. Java owns durable state, leases, quotas and tool outcomes."""
from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from typing import TypedDict
from uuid import UUID, uuid5

from langgraph.graph import StateGraph, START, END
from langsmith import tracing_context

from .credentials import vault
from .java_client import JavaFailure
from .model import ModelFailure
from .tools import definitions


@dataclass
class RunFrame:
    messages: list
    pending: list
    turns: int
    usage: dict = field(default_factory=dict)
    card_ready: bool = False
    text: str = ""
    done: bool = False
    context: dict = field(default_factory=dict)


class GraphState(TypedDict):
    frame: RunFrame


def reject_nonfinite_json(value):
    raise ValueError("Invalid JSON numeric constant")


def build_graph(java, run, model, config, instructions):
    run_id, lease = run["id"], run["leaseVersion"]

    async def checkpoint(frame):
        await java.request(f"/runs/{run_id}/checkpoint", {
            "leaseVersion": lease, "state": frame.messages, "pending": frame.pending,
            "turns": frame.turns, "usage": frame.usage,
        })

    async def restore_context(data):
        vault.require(config.credentialRef, config.baseUrl)
        return data

    async def refresh_context(data):
        try:
            context = await java.request(f"/runs/{run_id}/context", {"leaseVersion": lease})
        except JavaFailure as error:
            if error.result.get("code") == "SKILL_VERSION_CHANGED":
                raise ModelFailure("SKILL_VERSION_CHANGED", "选餐方法已更新，请重新发起任务") from None
            raise
        if type(context.get("profileRevision")) is not int or not isinstance(context.get("constraints"), dict):
            raise JavaFailure(503, {"code": "BUSINESS_RESULT_UNKNOWN", "message": "正在同步最新偏好与条件", "retryable": True})
        data["frame"].context = context
        return data

    async def call_model(data):
        frame = data["frame"]
        if frame.turns >= config.maxTurns:
            if frame.card_ready:
                frame.text = "已为你准备选餐卡片，请核对后由你确认支付。"
                frame.done = True
                return data
            raise ModelFailure("RUN_LIMIT", "本次选餐已达到查询轮数上限，请缩小范围或补充条件后继续")
        frame.turns += 1
        # A model query can repeat after a crash. Business effects cannot precede saved pending.
        await checkpoint(frame)
        partial, last_update = "", 0.0

        async def stream_delta(delta):
            nonlocal partial, last_update
            partial = "" if delta == "" else partial + delta
            if delta == "" or time.monotonic() - last_update > 0.25:
                try:
                    await java.request(f"/runs/{run_id}/delta", {
                        "leaseVersion": lease, "turn": frame.turns, "text": partial,
                    })
                except JavaFailure as error:
                    if error.result.get("code") in ("RUN_NO_LONGER_ACTIVE", "RUN_SUPERSEDED", "RUN_TIMEOUT", "PROFILE_CHANGED"):
                        raise
                last_update = time.monotonic()

        current_instructions = instructions + "\n服务端本步骤的当前上下文（版本和条件以此为准）：" + json.dumps(frame.context, ensure_ascii=False)
        reply = await model.complete(frame.messages, definitions(), current_instructions, on_delta=stream_delta)
        for key in ("input_tokens", "output_tokens", "total_tokens", "prompt_tokens", "completion_tokens"):
            value = reply.usage.get(key)
            if type(value) is int:
                frame.usage[key] = frame.usage.get(key, 0) + value
        frame.messages.extend(reply.append)
        frame.pending = [{**call, "stepId": str(uuid5(UUID(run_id), f"{frame.turns}:{call['id']}"))} for call in reply.calls]
        frame.text = reply.text
        if not frame.pending and not frame.text.strip():
            raise ModelFailure("MODEL_EMPTY_REPLY", "模型没有返回有效结果，请重试")
        return data

    async def persist_pending(data):
        await checkpoint(data["frame"])
        return data

    async def execute_java_tools(data):
        frame = data["frame"]
        call = frame.pending[0]
        try:
            try:
                arguments = json.loads(call["arguments"], parse_constant=reject_nonfinite_json)
            except (ValueError, TypeError):
                arguments = call["arguments"]
            execution = await java.execute(run_id, lease, call["stepId"], call["name"], arguments)
            if (execution.get("stepId") != call["stepId"]
                    or execution.get("outcome") not in ("SUCCEEDED", "FAILED")
                    or "result" not in execution or type(execution.get("cardReady")) is not bool):
                raise JavaFailure(503, {"code": "BUSINESS_RESULT_UNKNOWN", "message": "正在核实工具执行结果", "retryable": True})
        except JavaFailure as error:
            if error.result.get("code") == "SKILL_VERSION_CHANGED":
                raise ModelFailure("SKILL_VERSION_CHANGED", "选餐方法已更新，请重新发起任务") from None
            if error.result.get("code") == "RUN_LIMIT":
                raise ModelFailure("RUN_LIMIT", "本次查询已达到工具次数上限，请缩小范围后重试") from None
            # Unknown outcomes leave the original pending step intact for the next Java lease.
            raise
        frame.card_ready = execution["cardReady"]
        frame.messages.append(model.tool_result(call["id"], execution["result"]))
        frame.pending.pop(0)
        await checkpoint(frame)
        return data

    async def finish(data):
        frame = data["frame"]
        await java.request(f"/runs/{run_id}/finish", {
            "leaseVersion": lease, "text": frame.text, "failed": False, "code": None,
        })
        frame.done = True
        return data

    def after_restore(data):
        return "execute_java_tools" if data["frame"].pending else "call_model"

    def after_model(data):
        return "finish" if data["frame"].done else "persist_pending"

    def after_pending(data):
        return "execute_java_tools" if data["frame"].pending else "finish"

    def after_tool(data):
        return "execute_java_tools" if data["frame"].pending else "refresh_context"

    graph = StateGraph(GraphState)
    graph.add_node("restore_context", restore_context)
    graph.add_node("call_model", call_model)
    graph.add_node("persist_pending", persist_pending)
    graph.add_node("execute_java_tools", execute_java_tools)
    graph.add_node("refresh_context", refresh_context)
    graph.add_node("finish", finish)
    graph.add_edge(START, "restore_context")
    graph.add_edge("restore_context", "refresh_context")
    graph.add_conditional_edges("refresh_context", after_restore)
    graph.add_conditional_edges("call_model", after_model)
    graph.add_conditional_edges("persist_pending", after_pending)
    graph.add_conditional_edges("execute_java_tools", after_tool)
    graph.add_edge("finish", END)
    return graph.compile()


async def invoke_graph(graph, frame, config):
    # Local operation never enables LangSmith/cloud traces, even if a developer shell enables them.
    with tracing_context(enabled=False):
        return await graph.ainvoke(
            {"frame": frame},
            config={"recursion_limit": config.maxTurns * 4 + config.maxTools + 12, "callbacks": []},
        )
