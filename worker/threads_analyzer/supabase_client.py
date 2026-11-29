"""Minimal Supabase PostgREST client (service role) using only the standard library."""
from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any


class SupabaseError(RuntimeError):
    pass


class SupabaseREST:
    def __init__(self, url: str, service_role_key: str, timeout: float = 30):
        self.base = url.rstrip("/") + "/rest/v1"
        self.key = service_role_key
        self.timeout = timeout

    def _request(self, method: str, table: str, params: dict[str, str] | None = None,
                 body: Any = None, prefer: str | None = None) -> Any:
        url = f"{self.base}/{table}"
        if params:
            url += "?" + urllib.parse.urlencode(params, safe="(),.*:")
        headers = {"apikey": self.key, "authorization": f"Bearer {self.key}", "content-type": "application/json"}
        if prefer:
            headers["prefer"] = prefer
        data = json.dumps(body, ensure_ascii=False, default=str).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:  # noqa: S310 - configured project URL
                raw = resp.read().decode()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as exc:
            raise SupabaseError(f"{method} {table} -> HTTP {exc.code}: {exc.read().decode()[:300]}") from exc

    def select(self, table: str, **params: str) -> list[dict]:
        return self._request("GET", table, params) or []

    def insert(self, table: str, rows: list[dict] | dict, upsert: bool = False) -> list[dict]:
        prefer = "return=representation" + (",resolution=merge-duplicates" if upsert else "")
        return self._request("POST", table, body=rows, prefer=prefer) or []

    def update(self, table: str, values: dict, **filters: str) -> list[dict]:
        return self._request("PATCH", table, filters, values, prefer="return=representation") or []

    def delete(self, table: str, **filters: str) -> None:
        self._request("DELETE", table, filters)
