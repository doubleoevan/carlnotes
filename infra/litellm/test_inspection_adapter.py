"""Exercise the adapter inside its image without contacting a provider."""
import asyncio
import base64
import hashlib
import hmac
import json
import os
import time
import unittest
from unittest.mock import patch

import httpx
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

import inspection_adapter as adapter


class InspectionCapacityTest(unittest.IsolatedAsyncioTestCase):
    async def test_chat_during_inspections(self):
        secret = os.urandom(32).hex()
        cipher = AESGCM(hmac.digest(secret.encode(), b"inspection-adapter-v1", hashlib.sha256))
        release = asyncio.Event()
        ready = asyncio.Event()
        calls = []
        active = peak = helpers = peak_helpers = 0

        async def execute(payload, streaming):
            nonlocal active, peak, helpers, peak_helpers
            grant = json.loads(payload)
            calls.append(grant["inspectionId"])
            active += 1
            peak = max(peak, active)
            try:
                if not streaming:
                    helpers += 1
                    peak_helpers = max(peak_helpers, helpers)
                    if helpers == 3:
                        ready.set()
                    await release.wait()
                yield b'{"status":200}'
            finally:
                active -= 1
                if not streaming:
                    helpers -= 1

        with patch.dict(os.environ, LITELLM_MASTER_KEY=secret), patch("uvicorn.run") as serve:
            adapter.serve()
        transport = httpx.ASGITransport(app=serve.call_args.args[0])
        async with httpx.AsyncClient(transport=transport, base_url="http://fixture") as client:
            async def request(role, index, seconds=30):
                chat = role == "chat"
                grant = dict(ownerId="fixture", inspectionId=str(index), version=1,
                             role=role, modelId="stub", provider="openai", access={"apiKey":"fixture"},
                             expires=time.time()+seconds, body={"stream":chat})
                nonce = os.urandom(12)
                body = nonce + cipher.encrypt(nonce, json.dumps(grant).encode(), b"invocation")
                response = await client.post("/inspection", content=body)
                if response.status_code != 200:
                    return response.status_code, len(response.content)
                packet = base64.b64decode(response.content) if chat else response.content
                associated = nonce + bytes(8) if chat else nonce
                result = json.loads(cipher.decrypt(packet[:12], packet[12:], associated))
                return result["status"], len(response.content)

            with patch.object(adapter, "execute", execute):
                roles = sorted(adapter.ROLES - {"chat"})
                tasks = [asyncio.create_task(request(roles[i % len(roles)], i)) for i in range(40)]
                try:
                    await asyncio.wait_for(ready.wait(), 3)
                    await asyncio.sleep(0.02)
                    started = time.monotonic()
                    status, size = await request("chat", "reader", 0.3)
                    elapsed = 1000 * (time.monotonic() - started)
                    print("RESULT", json.dumps(dict(status=status, ms=elapsed, size=size,
                                                    peak=peak, peak_helpers=peak_helpers)))
                    # A disconnected helper must release a queued acquisition.
                    cancelled = asyncio.create_task(request("script", "cancelled"))
                    await asyncio.sleep(0)
                    cancelled.cancel()
                    with self.assertRaises(asyncio.CancelledError):
                        await cancelled
                    expired = asyncio.create_task(request("inspection", "expired", 0.01))
                    await asyncio.sleep(0.04)
                finally:
                    release.set()
                    results = await asyncio.gather(*tasks)
                self.assertEqual((await expired)[0], 408)
                self.assertEqual([code for code, _ in results], [200] * 40)
                self.assertEqual(status, 200)
                self.assertEqual((peak_helpers, peak, active), (3, 4, 0))
                self.assertCountEqual(calls, [str(i) for i in range(40)] + ["reader"])


if __name__ == "__main__":
    unittest.main()
