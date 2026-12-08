"""Private execution only. A single signed request starts a credential-isolated LiteLLM process."""
import asyncio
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
ROLES = {"fullRead", "inspection", "incrementalRead", "findingTitles", "script"}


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


async def invoke(grant):
    # One process per invocation prevents SDK globals, HTTP pools or fallback credentials crossing tenants.
    import litellm
    litellm.telemetry = False
    litellm.suppress_debug_info = True
    litellm.turn_off_message_logging = True
    script = grant["role"] == "script"
    fields = CHAT_FIELDS if script else MESSAGE_FIELDS
    data = {name: value for name, value in grant["body"].items() if name in fields}
    kwargs = options(grant)
    effort = grant["effort"]
    if effort not in ("xhigh", "high"):
        raise ValueError()
    kwargs.update(num_retries=0, caching=False, timeout=895, drop_params=False)
    if script:
        result = await litellm.acompletion(**kwargs, **data, reasoning_effort=effort)
    else:
        config = data.get("output_config") or {}
        data["output_config"] = {**config, "effort": effort}
        result = await litellm.anthropic_messages(**kwargs, **data, thinking={"type": "adaptive"})
    return result.model_dump(mode="json",exclude_none=True) if hasattr(result, "model_dump") else result


def child():
    # Redirect incidental SDK output before deserializing secrets. Return a sanitized status on any failure.
    output = os.dup(1)
    with open(os.devnull, "w") as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)
    try:
        response = asyncio.run(invoke(json.load(sys.stdin)))
        body = json.dumps({"result": response}).encode()
    except BaseException as exc:
        code = getattr(exc, "status_code", 502)
        body = json.dumps({"status": code if code in (401,402,403,404,429) else 502}).encode()
    with os.fdopen(output, "wb") as pipe:
        pipe.write(body)


def serve():
    from fastapi import FastAPI, Request, Response
    import uvicorn
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    secret = os.environ.pop("LITELLM_MASTER_KEY").encode()
    if len(secret) < 16:
        raise ValueError("Missing adapter authentication")
    cipher = AESGCM(hmac.digest(secret, b"inspection-adapter-v1", hashlib.sha256))
    used = {}
    slots = asyncio.Semaphore(4)

    @app.post("/inspection")
    async def inspection(request: Request):
        try:
            if not 28 < int(request.headers.get("content-length","0")) <= 16777216:
                return Response(status_code=413)
            packet = await request.body()
            nonce = packet[:12]
            clear = cipher.decrypt(nonce, packet[12:], b"invocation")
            grant = json.loads(clear)
            now = time.time()
            if not now <= grant["expires"] <= now + 65 or nonce in used:
                return Response(status_code=403)
            for key, expiry in list(used.items()):
                if expiry < now:
                    del used[key]
            used[nonce] = grant["expires"]
            if not all(grant.get(k) for k in ("ownerId","inspectionId","version","role","modelId")):
                return Response(status_code=403)
            options(grant)
            async with slots:
                if time.time() > grant["expires"]:
                    return Response(status_code=408)
                env = {"PATH": os.environ["PATH"], "LITELLM_LOCAL_MODEL_COST_MAP": "True", "AWS_EC2_METADATA_DISABLED": "true", "DO_NOT_TRACK": "1"}
                proc = await asyncio.create_subprocess_exec(sys.executable, __file__, "--invoke", stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL,env=env)
                try:
                    out, _ = await asyncio.wait_for(proc.communicate(clear), 915)
                finally:
                    if proc.returncode is None:
                        proc.kill()
                        await proc.wait()
            iv = os.urandom(12)
            return Response(iv+cipher.encrypt(iv,out,nonce),media_type="application/octet-stream")
        except Exception:
            return Response(status_code=403)
    uvicorn.run(app, host="0.0.0.0", port=4010,access_log=False,log_level="error",workers=1)


if __name__ == "__main__":
    if sys.argv[1:] == ["--invoke"]:
        child()
    else:
        serve()
