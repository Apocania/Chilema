"""One provider credential per Agent process. No file, database or environment fallback."""
from __future__ import annotations

import hmac
from urllib.parse import urlsplit

from .model import ModelFailure


def provider_url(value: str) -> str:
    value = value.strip().rstrip("/")
    parsed = urlsplit(value)
    local = parsed.hostname in ("localhost", "127.0.0.1", "::1")
    if (not parsed.hostname or parsed.username is not None or parsed.password is not None
            or parsed.query or parsed.fragment or any(ord(char) < 33 for char in value)
            or not (parsed.scheme == "https" or (parsed.scheme == "http" and local))):
        raise ValueError("远程模型必须使用 HTTPS；HTTP 只允许本机回环地址")
    return value


class CredentialVault:
    def __init__(self):
        self._reference = ""
        self._base_url = ""
        self._key = bytearray()

    def clear(self):
        # Wipe our owned buffer. Python/HTTP/TLS may retain temporary copies until collection.
        for index in range(len(self._key)):
            self._key[index] = 0
        self._key.clear()
        self._reference = self._base_url = ""

    def replace(self, reference: str, base_url: str, key: str):
        base_url = provider_url(base_url)
        if not reference or not key.strip():
            raise ValueError("请提供本次运行的 Key")
        encoded = bytearray(key.strip(), "utf-8")
        self.clear()
        self._reference, self._base_url, self._key = reference, base_url, encoded

    def available(self, reference: str, base_url: str) -> bool:
        return bool(self._key and reference and hmac.compare_digest(reference, self._reference)
                    and provider_url(base_url) == self._base_url)

    def require(self, reference: str, base_url: str):
        if self.available(reference, base_url):
            return
        if not reference and urlsplit(provider_url(base_url)).hostname in ("localhost", "127.0.0.1", "::1"):
            return  # Explicitly configured local services may have no authentication.
        raise ModelFailure("MODEL_KEY_REQUIRED", "本次运行尚未配置 Key 或 Key 已清除，请在管理员 Settings 重新输入")

    def resolve(self, reference: str, base_url: str) -> str:
        self.require(reference, base_url)
        return self._key.decode("utf-8") if reference else ""


vault = CredentialVault()
