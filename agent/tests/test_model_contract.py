"""Offline provider-contract checks, not a substitute for a configured real-model smoke run."""
import json
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from pydantic import ValidationError

from chilema_agent.model import ModelClient, ModelConfig, ModelFailure, probe
from chilema_agent.tools import validate
from chilema_agent.credentials import vault


class ModelProtocolTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        vault.replace("test-session", "https://invalid/v1", "test-secret")
    def tearDown(self):
        vault.clear()

    async def check_roundtrip(self, protocol):
        requests = []

        def provider(request):
            body = json.loads(request.content)
            requests.append(body)
            self.assertEqual("Bearer test-secret", request.headers["Authorization"])
            if len(requests) == 1:
                state = body["input"] if protocol == "responses" else body["messages"]
                text = state[-1]["content"]
                nonce = text.split("nonce 为 ", 1)[1].split("。", 1)[0]
                args = json.dumps({"nonce": nonce})
                if protocol == "responses":
                    result = {"status": "completed", "output": [{"type": "function_call", "call_id": "probe-1", "name": "check_connection", "arguments": args}]}
                else:
                    result = {"choices": [{"finish_reason": "tool_calls", "message": {"role": "assistant", "content": None,
                        "tool_calls": [{"id": "probe-1", "type": "function", "function": {"name": "check_connection", "arguments": args}}]}}]}
            else:
                state = body["input"] if protocol == "responses" else body["messages"]
                last = state[-1]
                output = json.loads(last["output"] if protocol == "responses" else last["content"])
                if protocol == "responses":
                    self.assertEqual("probe-1", last["call_id"])
                    result = {"status": "completed", "output": [{"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": output["proof"]}]}]}
                else:
                    self.assertEqual("probe-1", last["tool_call_id"])
                    result = {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": output["proof"]}}]}
            return httpx.Response(200, json=result)

        original = httpx.AsyncClient
        def client(**kwargs):
            return original(transport=httpx.MockTransport(provider), **kwargs)
        vault.replace("test-session", "https://provider.invalid/v1", "test-secret")
        config = ModelConfig(protocol=protocol, baseUrl="https://provider.invalid/v1", model="test", credentialRef="test-session")
        self.assertNotIn("test-secret", repr(config))
        with patch("chilema_agent.model.httpx.AsyncClient", side_effect=client):
            self.assertTrue((await probe(config))["ok"])
        self.assertEqual(2, len(requests))

    async def test_responses_roundtrip_preserves_tool_identity_and_result(self):
        await self.check_roundtrip("responses")

    async def test_chat_roundtrip_preserves_tool_identity_and_result(self):
        await self.check_roundtrip("chat_completions")

    async def test_auth_failure_does_not_expose_provider_error_or_key(self):
        original = httpx.AsyncClient
        with patch("chilema_agent.model.httpx.AsyncClient", side_effect=lambda **kw: original(
            transport=httpx.MockTransport(lambda req: httpx.Response(401, json={"error": {"message": "test-secret"}})), **kw)):
            with self.assertRaises(ModelFailure) as result:
                await ModelClient(ModelConfig(credentialRef="test-session", protocol="responses", baseUrl="https://invalid/v1", model="test")).complete([], [], "test")
        self.assertEqual("MODEL_AUTH_FAILED", result.exception.code)
        self.assertNotIn("test-secret", str(result.exception))

    async def test_truncated_response_cannot_be_treated_as_a_final_answer(self):
        model = ModelClient(ModelConfig(credentialRef="test-session", protocol="responses", baseUrl="https://invalid/v1", model="test"))
        with self.assertRaises(ValueError):
            model._reply({"status": "incomplete", "output": []})

    async def test_chat_compatibility_retry_recovers_from_a_connection_failure(self):
        requests = []
        def provider(request):
            body = json.loads(request.content)
            requests.append(body)
            if len(requests) == 1:
                return httpx.Response(400, json={"error": {"param": "max_completion_tokens"}})
            self.assertNotIn("max_completion_tokens", body)
            self.assertEqual(2048, body["max_tokens"])
            if len(requests) == 2:
                raise httpx.ConnectError("provider connection lost", request=request)
            if len(requests) == 3:
                return httpx.Response(503)
            return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {
                "role": "assistant", "content": "已恢复，可以继续选餐。"}}]})
        original = httpx.AsyncClient
        with patch("chilema_agent.model.httpx.AsyncClient", side_effect=lambda **kw: original(
            transport=httpx.MockTransport(provider), **kw)), patch("chilema_agent.model.asyncio.sleep", new_callable=AsyncMock):
            reply = await ModelClient(ModelConfig(credentialRef="test-session", protocol="chat_completions", baseUrl="https://invalid/v1", model="test")).complete([], [], "test")
        self.assertEqual("已恢复，可以继续选餐。", reply.text)
        self.assertEqual(4, len(requests))


class StreamingProtocolTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        vault.replace("test-session", "https://invalid/v1", "test-secret")
    def tearDown(self):
        vault.clear()

    async def test_chat_arguments_are_assembled_before_a_tool_can_execute(self):
        events = [
            {"choices": [{"index": 0, "delta": {"role": "assistant", "reasoning_content": "private reasoning", "content": "先查菜单", "tool_calls": [{"index": 0, "id": "call-stream", "type": "function", "function": {"name": "search_menu", "arguments": '{"query":"'}}]}, "finish_reason": None}]},
            {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "function": {"arguments": 'rice","storeId":null}'}}]}, "finish_reason": None}]},
            {"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]},
        ]
        body = "".join("data: " + json.dumps(event) + "\n\n" for event in events) + "data: [DONE]\n\n"
        original = httpx.AsyncClient
        deltas = []
        async def delta(text): deltas.append(text)
        with patch("chilema_agent.model.httpx.AsyncClient", side_effect=lambda **kw: original(
            transport=httpx.MockTransport(lambda req: httpx.Response(200, headers={"Content-Type": "text/event-stream"}, content=body.encode())), **kw)):
            reply = await ModelClient(ModelConfig(credentialRef="test-session", protocol="chat_completions", baseUrl="https://invalid/v1", model="test")).complete([], [], "test", on_delta=delta)
        self.assertEqual({"query": "rice", "storeId": None}, json.loads(reply.calls[0]["arguments"]))
        self.assertEqual("call-stream", reply.calls[0]["id"])
        self.assertNotIn("private reasoning", "".join(deltas))
        self.assertEqual("private reasoning", reply.append[0]["reasoning_content"])

    async def test_response_stream_without_completion_is_an_error(self):
        body = 'data: {"type":"response.output_text.delta","delta":"partial"}\n\n'
        original = httpx.AsyncClient
        async def delta(text): pass
        with patch("chilema_agent.model.httpx.AsyncClient", side_effect=lambda **kw: original(
            transport=httpx.MockTransport(lambda req: httpx.Response(200, headers={"Content-Type": "text/event-stream"}, content=body.encode())), **kw)):
            with self.assertRaises(ModelFailure) as result:
                await ModelClient(ModelConfig(credentialRef="test-session", protocol="responses", baseUrl="https://invalid/v1", model="test")).complete([], [], "test", on_delta=delta)
        self.assertEqual("MODEL_STREAM_INCOMPLETE", result.exception.code)


class ToolBoundaryTest(unittest.TestCase):
    def test_model_cannot_supply_identity_or_invoke_payment(self):
        with self.assertRaises(ValueError):
            validate("pay_order", "{}")
        with self.assertRaises(ValueError):
            validate("search_menu", '{"query":"rice","storeId":null,"userId":2}')

    def test_quantity_and_amount_constraints_apply_before_business_call(self):
        with self.assertRaises(ValueError):
            validate("quote_selection", json.dumps({"items": [{"skuId": 1011, "quantity": -1, "note": ""}],
                "addressId": 1, "couponId": None}))
