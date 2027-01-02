"""Private execution only. A single signed request starts a credential-isolated LiteLLM process."""
import asyncio
import base64
import hashlib
import hmac
import json
import os
import re
import sys
import time
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

# Allowed request fields are data, never provider options, credentials or routing overrides.
MESSAGE_FIELDS = {"messages", "max_tokens", "system", "temperature", "tools", "tool_choice", "output_config", "cache_control", "stop_sequences", "top_p"}
CHAT_FIELDS = {"messages", "max_tokens", "max_completion_tokens", "temperature", "response_format", "tool_choice", "tools", "top_p", "stop"}
ROLES = {"fullRead", "inspection", "incrementalRead", "findingTitles", "script", "chat"}


def options(grant):
    provider = grant["provider"]
    model = grant["modelId"]
    if grant["role"] not in ROLES or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,499}", model) or ".." in model or "://" in model:
        raise ValueError()
    credential = grant["access"]
    if provider in ("anthropic", "openai"):
        return {"model": provider + "/" + model, "api_key": credential["apiKey"]}
    if provider == "bedrock":
        return {"model": "bedrock/" + model, "aws_region_name": credential["region"],
                "aws_access_key_id": credential["accessKeyId"], "aws_secret_access_key": credential["secretAccessKey"],
                "aws_session_token": credential.get("sessionToken")}
    if provider == "vertex":
        return {"model": "vertex_ai/" + model, "vertex_project": credential["project"],
                "vertex_location": credential["location"], "vertex_credentials": json.dumps({
                    "type": "service_account", "private_key": credential["privateKey"],
                    "client_email": credential["clientEmail"], "project_id": credential["project"],
                    "token_uri": "https://oauth2.googleapis.com/token"})}
    raise ValueError()


async def invoke(grant, response_pipe):
    # One process per invocation prevents SDK globals, HTTP pools or fallback credentials crossing tenants.
    import litellm
    litellm.telemetry = False
    litellm.suppress_debug_info = True
    litellm.turn_off_message_logging = True
    uses_chat_completion = grant["role"] in ("script", "chat")
    allowed_fields = CHAT_FIELDS if uses_chat_completion else MESSAGE_FIELDS
    provider_request = {name: value for name, value in grant["body"].items() if name in allowed_fields}
    provider_options = options(grant)
    effort = grant["effort"]
    if effort not in ("xhigh", "high"):
        raise ValueError()
    provider_options.update(num_retries=0, caching=False, timeout=895, drop_params=False)
    if streams_chat(grant):
        provider_stream = await litellm.acompletion(
            **provider_options, **provider_request, reasoning_effort=effort, stream=True,
            stream_options={"include_usage": True},
        )
        async for provider_chunk in provider_stream:
            emit(response_pipe, {"result": provider_chunk.model_dump(mode="json", exclude_none=True)})
        return {"done": True}
    if uses_chat_completion:
        provider_result = await litellm.acompletion(**provider_options, **provider_request, reasoning_effort=effort)
    else:
        output_config = provider_request.get("output_config") or {}
        provider_request["output_config"] = {**output_config, "effort": effort}
        provider_result = await litellm.anthropic_messages(
            **provider_options, **provider_request, thinking={"type": "adaptive"},
        )
    return {
        "result": provider_result.model_dump(mode="json", exclude_none=True)
        if hasattr(provider_result, "model_dump") else provider_result,
    }


def streams_chat(grant):
    return grant["role"] == "chat" and grant["body"].get("stream") is True


def emit(response_pipe, provider_message):
    response_pipe.write(json.dumps(provider_message).encode() + b"\n")
    response_pipe.flush()


def is_retention_rejection(message):
    # Match an explicit retention code or a policy denial.
    policy = r"(?:zero[ _-]data[ _-]retention|data[ _-]retention|zdr|zero[ _-]retention|30[ -]day retention|data sharing)"
    denial = r"(?:requires?|must (?:enable|disable)|enable|disable|not (?:available|allowed|supported|compatible)|unsupported|incompatible|cannot be used|unavailable)"
    return bool(
        re.search(rf"\b{denial}\b[^.;\n]{{0,80}}\b{policy}\b", message)
        or re.search(rf"\b{policy}\b[^.;\n]{{0,50}}\b(?:is |are )?(?:required|not supported|incompatible|not permitted|must be (?:enabled|disabled))\b", message)
        or message.strip() in ("zero data retention", "data_retention", "data_retention_error")
    )


def classify_provider_error(provider_error):
    # Return only bounded failure codes. Provider messages can contain account details.
    status = getattr(provider_error, "status_code", 502)
    if type(status) is not int or not 400 <= status < 600:
        return {"status": 502}
    if status in (400, 403):
        message = str(provider_error).lower()
        if status == 400 and ("schema_enforcement_failed" in message or
                              "could not be completed to match the schema" in message):
            return {"status": 400, "rejection": "schema_enforcement_failed"}
        if is_retention_rejection(message):
            return {"status": status, "rejection": "data_retention"}
    return {"status": status}


def child():
    # Redirect incidental SDK output before deserializing secrets. Return a sanitized status on any failure.
    response_descriptor = os.dup(1)
    with open(os.devnull, "w") as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)
    with os.fdopen(response_descriptor, "wb") as response_pipe:
        try:
            emit(response_pipe, asyncio.run(invoke(json.load(sys.stdin), response_pipe)))
        except BaseException as provider_error:
            emit(response_pipe, classify_provider_error(provider_error))


async def execute(decrypted_request, is_streaming):
    # The child runs the provider SDK. Stop it when the caller leaves or the deadline expires.
    provider_environment = {
        "PATH": os.environ["PATH"],
        "LITELLM_LOCAL_MODEL_COST_MAP": "True",
        "AWS_EC2_METADATA_DISABLED": "true",
        "DO_NOT_TRACK": "1",
    }
    provider_process = await asyncio.create_subprocess_exec(
        sys.executable, __file__, "--invoke",
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        limit=16777216, env=provider_environment,
    )
    try:
        async with asyncio.timeout(915):
            if not is_streaming:
                response_bytes, _ = await provider_process.communicate(decrypted_request)
                yield response_bytes
                return
            provider_process.stdin.write(decrypted_request)
            await provider_process.stdin.drain()
            provider_process.stdin.close()
            async for response_line in provider_process.stdout:
                yield response_line
            await provider_process.wait()
    finally:
        if provider_process.returncode is None:
            provider_process.kill()
            await provider_process.wait()


def serve():
    from fastapi import FastAPI, Request, Response
    from fastapi.responses import StreamingResponse
    from contextlib import aclosing
    import uvicorn
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    secret = os.environ.pop("LITELLM_MASTER_KEY").encode()
    if len(secret) < 16:
        raise ValueError("Missing adapter authentication")
    cipher = AESGCM(hmac.digest(secret, b"inspection-adapter-v1", hashlib.sha256))
    used_request_nonces = {}
    # Reserve one of the four provider processes for chat under helper load.
    helper_slots = asyncio.Semaphore(3)
    provider_slots = asyncio.Semaphore(4)

    def seal(payload_bytes, associated_data):
        iv = os.urandom(12)
        return iv + cipher.encrypt(iv, payload_bytes, associated_data)

    async def frames(decrypted_request, request_nonce, grant_expiry, is_streaming):
        # An expired grant never reached the provider. Authenticate that refusal so the hold can settle.
        def seal_chat_packet(payload_bytes, frame_sequence):
            if not is_streaming:
                return seal(payload_bytes, request_nonce)
            sealed_frame = seal(payload_bytes, request_nonce + frame_sequence.to_bytes(8, "big"))
            return base64.b64encode(sealed_frame) + b"\n"

        try:
            await asyncio.wait_for(provider_slots.acquire(), timeout=max(0, grant_expiry - time.time()))
        except asyncio.TimeoutError:
            yield seal_chat_packet(b'{"status":429}', 0)
            return
        try:
            if time.time() > grant_expiry:
                yield seal_chat_packet(b'{"status":429}', 0)
                return
            # A helper has one envelope but must also stop if the caller disconnects while queued.
            async with aclosing(execute(decrypted_request, is_streaming)) as response_lines:
                frame_sequence = 0
                async for response_line in response_lines:
                    yield seal_chat_packet(response_line, frame_sequence)
                    frame_sequence += 1
        finally:
            provider_slots.release()

    @app.post("/inspection")
    async def inspection(request: Request):
        try:
            if not 28 < int(request.headers.get("content-length","0")) <= 16777216:
                return Response(status_code=413)
            encrypted_request = await request.body()
            request_nonce = encrypted_request[:12]
            decrypted_request = cipher.decrypt(request_nonce, encrypted_request[12:], b"invocation")
            grant = json.loads(decrypted_request)
            now = time.time()
            if not now <= grant["expires"] <= now + 65 or request_nonce in used_request_nonces:
                return Response(status_code=403)
            for key, expiry in list(used_request_nonces.items()):
                if expiry < now:
                    del used_request_nonces[key]
            used_request_nonces[request_nonce] = grant["expires"]
            if not all(grant.get(k) for k in ("ownerId","inspectionId","version","role","modelId")):
                return Response(status_code=403)
            options(grant)
            if grant["role"] == "chat":
                chat_packets = frames(decrypted_request, request_nonce, grant["expires"], streams_chat(grant))
                return StreamingResponse(chat_packets, media_type="application/octet-stream")
            async with helper_slots, provider_slots:
                if time.time() > grant["expires"]:
                    return Response(status_code=408)
                async with aclosing(execute(decrypted_request, False)) as response_lines:
                    return Response(seal(await anext(response_lines), request_nonce), media_type="application/octet-stream")
        except Exception:
            return Response(status_code=403)
    uvicorn.run(app, host="0.0.0.0", port=4010,access_log=False,log_level="error",workers=1)


if __name__ == "__main__":
    if sys.argv[1:] == ["--invoke"]:
        child()
    else:
        serve()
