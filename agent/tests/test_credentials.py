import os
import unittest
from uuid import uuid4
from unittest.mock import patch, AsyncMock

import httpx
from chilema_agent.app import app, lifespan
from chilema_agent.credentials import vault, CredentialVault, provider_url
from chilema_agent.model import ModelConfig, ModelFailure


class CredentialLifecycleTest(unittest.IsolatedAsyncioTestCase):
    def tearDown(self):
        vault.clear()

    async def test_only_admin_can_set_key_and_no_read_endpoint_returns_it(self):
        reference = str(uuid4())
        payload = {"credentialRef": reference, "baseUrl": "https://provider.invalid/v1", "apiKey": "private-test-key"}
        with patch.dict(os.environ, {"AGENT_ADMIN_TOKEN":"admin", "AGENT_WORKER_TOKEN":"worker"}):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://internal.test") as client:
                rejected = await client.put("/internal/credentials", json=payload, headers={"X-Agent-Service":"worker"})
                self.assertEqual(403, rejected.status_code)
                saved = await client.put("/internal/credentials", json=payload, headers={"X-Agent-Admin":"admin"})
                self.assertEqual({"hasKey": True}, saved.json())
                status = await client.post("/internal/credentials/status", json={"credentialRef":reference,"baseUrl":payload["baseUrl"]}, headers={"X-Agent-Service":"worker"})
                self.assertEqual({"hasKey":True}, status.json())
                config = {"protocol":"chat_completions", "model":"test", "baseUrl":payload["baseUrl"], "credentialRef":reference}
                with patch("chilema_agent.app.probe", new=AsyncMock(return_value={"ok":True})):
                    result = await client.post("/internal/probe", json=config, headers={"X-Agent-Service":"worker"})
                    self.assertEqual(200, result.status_code)
                invalid = await client.post("/internal/probe", json={**config,"apiKey":"private-test-key"}, headers={"X-Agent-Service":"worker"})
                self.assertEqual(400, invalid.status_code)
                self.assertNotIn("private-test-key", invalid.text)
                cleared = await client.post("/internal/credentials/clear", headers={"X-Agent-Admin":"admin"})
                self.assertEqual({"hasKey":False}, cleared.json())
                self.assertFalse(vault.available(reference, payload["baseUrl"]))

    async def test_shutdown_and_next_start_require_reentry_even_with_same_saved_reference(self):
        reference, url = str(uuid4()), "https://provider.invalid/v1"
        with patch("chilema_agent.app.worker_loop", new=AsyncMock()):
            async with lifespan(app):
                vault.replace(reference,url,"session-only-key")
                self.assertTrue(vault.available(reference,url))
            self.assertFalse(vault.available(reference,url))
            async with lifespan(app):
                with self.assertRaises(ModelFailure):
                    vault.resolve(reference,url)

    async def test_provider_change_rotation_and_insecure_remote_transport_cannot_reuse_key(self):
        first, second = str(uuid4()), str(uuid4())
        vault.replace(first,"https://provider.invalid/v1","first-key")
        with self.assertRaises(ModelFailure):
            vault.resolve(first,"https://another.invalid/v1")
        old_buffer = vault._key
        vault.replace(second,"https://provider.invalid/v1","second-key")
        self.assertEqual(bytearray(), old_buffer)
        self.assertFalse(vault.available(first,"https://provider.invalid/v1"))
        self.assertFalse(CredentialVault().available(second,"https://provider.invalid/v1"))
        for url in ["http://remote.invalid/v1","https://user:pass@provider.invalid/v1","https://provider.invalid/v1?key=x"]:
            with self.assertRaises(ValueError):
                provider_url(url)
        self.assertEqual("http://127.0.0.1:8089", provider_url("http://127.0.0.1:8089/"))
        with self.assertRaises(ValueError):
            ModelConfig(protocol="responses",model="test",baseUrl="https://provider.invalid/v1",apiKey="forbidden")
