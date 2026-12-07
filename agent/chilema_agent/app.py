from __future__ import annotations

import asyncio
import hmac
import os
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from uuid import UUID

from .model import ModelConfig, ModelFailure, probe
from .credentials import vault, provider_url
from .runner import worker_loop


async def service_identity(x_agent_service: str = Header(default="")):
    expected = os.environ.get("AGENT_WORKER_TOKEN", "")
    if not expected or not hmac.compare_digest(expected.encode(), x_agent_service.encode()):
        return_identity_error()


def return_identity_error():
    from fastapi import HTTPException
    raise HTTPException(403, "内部服务身份无效")


async def admin_identity(x_agent_admin: str = Header(default="")):
    expected = os.environ.get("AGENT_ADMIN_TOKEN", "")
    if not expected or not hmac.compare_digest(expected.encode(), x_agent_admin.encode()):
        return_identity_error()


class CredentialInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    credentialRef: UUID
    baseUrl: str = Field(max_length=500)
    apiKey: SecretStr = Field(min_length=1, max_length=10000)


class CredentialStatus(BaseModel):
    model_config = ConfigDict(extra="forbid")
    credentialRef: str = Field(default="", max_length=64)
    baseUrl: str = Field(max_length=500)


@asynccontextmanager
async def lifespan(app: FastAPI):
    vault.clear()
    worker = asyncio.create_task(worker_loop())
    try:
        yield
    finally:
        worker.cancel()
        await asyncio.gather(worker, return_exceptions=True)
        vault.clear()


app = FastAPI(title="Chilema Agent internal service", lifespan=lifespan,
              docs_url=None, redoc_url=None, openapi_url=None)


@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    # FastAPI's default validation response includes the rejected input (possibly an API key).
    return JSONResponse({"ok": False, "code": "INVALID_CONFIG", "message": "模型配置字段无效"}, status_code=400)


@app.get("/health")
async def health():
    return {"status": "UP"}


@app.put("/internal/credentials", dependencies=[Depends(admin_identity)])
async def set_credential(input: CredentialInput):
    try:
        vault.replace(str(input.credentialRef), input.baseUrl, input.apiKey.get_secret_value())
    except ValueError:
        return JSONResponse({"code": "INVALID_CREDENTIAL", "message": "请检查地址和本次运行的 Key；远程模型必须使用 HTTPS"}, status_code=400)
    return {"hasKey": True}


@app.post("/internal/credentials/clear", dependencies=[Depends(admin_identity)])
async def clear_credential():
    vault.clear()
    return {"hasKey": False}


@app.post("/internal/credentials/status", dependencies=[Depends(service_identity)])
async def credential_status(input: CredentialStatus):
    try:
        return {"hasKey": vault.available(input.credentialRef, input.baseUrl)}
    except ValueError:
        return {"hasKey": False}


@app.post("/internal/probe", dependencies=[Depends(service_identity)])
async def model_probe(config: ModelConfig):
    try:
        return await probe(config)
    except ModelFailure as error:
        return JSONResponse({"ok": False, "code": error.code, "message": str(error)}, status_code=422)
    except TimeoutError:
        return JSONResponse({"ok": False, "code": "MODEL_TIMEOUT", "message": "模型能力探测超时"}, status_code=504)
    except Exception:
        return JSONResponse({"ok": False, "code": "MODEL_PROBE_FAILED", "message": "模型能力探测失败，请检查协议和服务状态"}, status_code=502)
