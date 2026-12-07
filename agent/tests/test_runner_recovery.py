import unittest
import copy
from datetime import datetime, timedelta, timezone
from unittest.mock import patch, AsyncMock
from types import SimpleNamespace

from chilema_agent.model import Reply
from chilema_agent.runner import execute_run
from chilema_agent.credentials import vault
from chilema_agent.java_client import JavaFailure


class SavedStepRecoveryTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        vault.replace("test-session", "https://invalid/v1", "test-secret")
    def tearDown(self):
        vault.clear()

    async def test_unknown_committed_step_stays_pending_and_replays_at_quota(self):
        class Java:
            def __init__(self): self.steps=[]; self.saved=[]; self.finished=None
            async def execute(self,run,lease,step,name,args):
                self.steps.append(step)
                if len(self.steps)==1: raise JavaFailure(503,{"code":"BUSINESS_UNAVAILABLE","retryable":True})
                return {"stepId":step,"outcome":"SUCCEEDED","result":{"cardId":"existing-card"},"toolCount":1,"cardReady":True}
            async def request(self,path,body):
                if path.endswith("/context"): return {"profileRevision":0,"constraints":{}}
                if path.endswith("/checkpoint"): self.saved.append(copy.deepcopy(body))
                if path.endswith("/finish"): self.finished=body
                return {}
        java=Java()
        run={"id":"00000000-0000-4000-8000-000000000001","leaseVersion":2,
             "config":{"protocol":"chat_completions","baseUrl":"https://invalid/v1","model":"test","credentialRef":"test-session","maxTools":1},
             "state":[],"pending":[{"id":"call","stepId":"committed-step","name":"present_order_card","arguments":"{}"}],
             "turns":1,"toolCount":1,"addresses":[],"deadlineAt":(datetime.now(timezone.utc)+timedelta(seconds=30)).isoformat()}
        with patch("chilema_agent.runner.ModelClient.complete",return_value=Reply("卡片已准备好",[],[],{})) as model:
            with self.assertRaises(JavaFailure): await execute_run(java,run)
            self.assertEqual("committed-step",run["pending"][0]["stepId"])
            self.assertEqual([],java.saved)
            model.assert_not_awaited()
            await execute_run(java,run)
        self.assertEqual(["committed-step","committed-step"],java.steps)
        self.assertEqual([],run["pending"])
        self.assertFalse(java.finished["failed"])

    async def test_old_pending_business_step_is_not_resumed_without_this_runs_key(self):
        vault.clear()
        java = SimpleNamespace(execute=AsyncMock(), request=AsyncMock(return_value={}))
        run = {"id":"00000000-0000-4000-8000-000000000001", "leaseVersion":2,
               "config":{"protocol":"chat_completions","baseUrl":"https://invalid/v1","model":"test","credentialRef":"old-session"},
               "state":[],"pending":[{"id":"call","stepId":"saved-step","name":"claim_coupon","arguments":"{\"couponId\":1}"}],
               "turns":1,"toolCount":0,"addresses":[],"addressId":None,
               "deadlineAt":(datetime.now(timezone.utc)+timedelta(seconds=30)).isoformat()}
        await execute_run(java,run)
        java.execute.assert_not_awaited()
        finish = next(call for call in java.request.await_args_list if call.args[0].endswith("/finish"))
        self.assertEqual("MODEL_KEY_REQUIRED",finish.args[1]["code"])
    async def test_recovered_pending_call_uses_original_step_before_next_model_request(self):
        class Java:
            def __init__(self):
                self.steps, self.saved, self.finished = [], [], None
            async def execute(self, run_id, lease, step, name, arguments):
                self.steps.append((run_id, lease, step, name, arguments))
                return {"stepId":step,"outcome":"SUCCEEDED","result":{"stores":[]},"toolCount":1,"cardReady":False}
            async def request(self, path, body):
                if path.endswith("/context"): return {"profileRevision":0,"constraints":{}}
                if path.endswith("/checkpoint"):
                    self.saved.append(body.copy())
                elif path.endswith("/finish"):
                    self.finished = body
                return {"saved": True}
        java = Java()
        run = {"id": "00000000-0000-4000-8000-000000000001", "leaseVersion": 2,
               "config": {"protocol": "chat_completions", "baseUrl": "https://invalid/v1", "model": "test", "credentialRef":"test-session"},
               "state": [{"role": "assistant", "content": None, "tool_calls": [{"id": "call-original", "type": "function",
                   "function": {"name": "list_stores", "arguments": "{}"}}]}],
               "pending": [{"id": "call-original", "name": "list_stores", "arguments": "{}", "stepId": "original-step"}],
               "turns": 1, "toolCount": 0, "addresses": [], "addressId": None,
               "cards": [{"cardId": "previous-card", "orderId": "previous-order", "status": "REFUNDED"}],
               "deadlineAt": (datetime.now(timezone.utc) + timedelta(seconds=30)).isoformat()}
        async def answer(state, *args, **kwargs):
            self.assertEqual("call-original", state[-1]["tool_call_id"])
            self.assertEqual(1, len(java.steps))
            self.assertIn('"orderId": "previous-order"', args[1])
            self.assertIn('"status": "REFUNDED"', args[1])
            return Reply("当前没有营业店铺，可以稍后再试。", [], [{"role": "assistant", "content": "当前没有营业店铺"}], {})
        with patch("chilema_agent.runner.ModelClient.complete", side_effect=answer):
            await execute_run(java, run)
        self.assertEqual("original-step", java.steps[0][2])
        self.assertEqual(2, java.steps[0][1])
        self.assertFalse(java.finished["failed"])
        self.assertEqual([], java.saved[0]["pending"])
