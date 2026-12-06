"""Minimal HTTP layer for the Disband bot API (stdlib only)."""

import http.client
import json
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from .errors import AuthError, HttpError, PermissionError, RateLimitError


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """For a urllib opener swapped in by hand: never follow a redirect."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class _Response:
    """What REST._parse reads: the status, the headers and the body."""

    def __init__(self, status, headers, body):
        self.status = status
        self.headers = headers
        self._body = body

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


class _KeepAliveOpener:
    """Sends requests over one connection per thread, kept open between calls.

    urllib opens a new TCP and TLS connection for every request, which added
    ~130 ms to each gateway poll and each reply. Handlers run on the gateway
    thread, so a reply goes out on the connection the poll just used.

    Redirects are never followed: a 3xx comes back as a response and becomes
    an HttpError, so the token is never sent anywhere else.
    """

    # Reopen rather than reuse a connection idle this long (seconds).
    IDLE_LIMIT = 50.0

    def __init__(self):
        self._local = threading.local()

    def _connection(self, scheme, host, port, timeout):
        state = self._local
        key = (scheme, host, port)
        conn = getattr(state, "conn", None)
        if conn is not None and (state.key != key or time.monotonic() - state.used > self.IDLE_LIMIT):
            self._discard()
            conn = None
        fresh = conn is None
        if fresh:
            cls = http.client.HTTPSConnection if scheme == "https" else http.client.HTTPConnection
            conn = cls(host, port, timeout=timeout)
            state.conn, state.key, state.used = conn, key, time.monotonic()
        conn.timeout = timeout
        if conn.sock is not None:
            conn.sock.settimeout(timeout)
        return conn, fresh

    def _discard(self):
        conn = getattr(self._local, "conn", None)
        self._local.conn = None
        if conn is not None:
            conn.close()

    def open(self, req, timeout):
        parts = urlsplit(req.full_url)
        target = (parts.path or "/") + ("?" + parts.query if parts.query else "")
        headers = dict(req.header_items())
        while True:
            conn, fresh = self._connection(parts.scheme, parts.hostname, parts.port, timeout)
            try:
                conn.request(req.get_method(), target, body=req.data, headers=headers)
                resp = conn.getresponse()
                body = resp.read()
            except (http.client.RemoteDisconnected, ConnectionResetError, BrokenPipeError) as exc:
                self._discard()
                if fresh:
                    raise urllib.error.URLError(exc)
                # The server closed a kept-alive connection before taking the
                # request: send it once more on a new one.
                continue
            except (OSError, http.client.HTTPException) as exc:
                self._discard()
                raise urllib.error.URLError(exc)
            self._local.used = time.monotonic()
            if resp.will_close:
                self._discard()
            return _Response(resp.status, resp.headers, body)


class REST:
    def __init__(self, client):
        self.client = client
        self.base_url = client.base_url
        self.opener = _KeepAliveOpener()

    def _headers(self):
        return {
            "Authorization": "Bot " + self.client.token,
            "Content-Type": "application/json",
            "User-Agent": "disband-bot (+https://www.disband.dev)",
        }

    def _parse(self, response, raw):
        try:
            body = json.loads(raw.decode("utf-8")) if raw else None
        except (ValueError, UnicodeDecodeError):
            body = None
        if 200 <= response.status < 300:
            return body
        message = (body or {}).get("error") if isinstance(body, dict) else None
        message = message or "Request failed with status %d" % response.status
        if response.status == 401:
            raise AuthError(response.status, message, body)
        if response.status == 429:
            retry = 0
            try:
                retry = float(response.headers.get("Retry-After") or 0)
            except (TypeError, ValueError):
                retry = 0
            raise RateLimitError(response.status, message, body, retry)
        if response.status == 403:
            raise PermissionError(response.status, message, body)
        raise HttpError(response.status, message, body)

    def _send(self, method, path, data):
        req = urllib.request.Request(
            self.base_url + path,
            data=data,
            headers=self._headers(),
            method=method,
        )
        try:
            with self.opener.open(req, timeout=max(float(self.client.gateway_timeout) + 10.0, 30.0)) as resp:
                return self._parse(resp, resp.read())
        except urllib.error.HTTPError as e:
            return self._parse(e, e.read())
        except urllib.error.URLError as e:
            raise HttpError(0, "Network error: %s" % e.reason)

    def request(self, method, path, body=None):
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
        attempt = 0
        while True:
            try:
                return self._send(method, path, data)
            except RateLimitError as e:
                # A 429 wasn't carried out, so it's safe to send again once
                # the limit resets.
                retries = getattr(self.client, "max_retries", 3)
                if not getattr(self.client, "retry_rate_limits", True) or attempt >= retries:
                    raise
                after = getattr(e, "retry_after_seconds", 0) or 0
                wait = after if after > 0 else 2 ** attempt
                time.sleep(min(float(wait), 60.0))
                attempt += 1

    def get(self, path):
        return self.request("GET", path)

    def post(self, path, body=None):
        return self.request("POST", path, body)

    def put(self, path, body=None):
        return self.request("PUT", path, body)

    def patch(self, path, body=None):
        return self.request("PATCH", path, body)

    def delete(self, path):
        return self.request("DELETE", path)
