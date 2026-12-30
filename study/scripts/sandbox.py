#!/usr/bin/env python3
"""Run untrusted repository code for the AI pull request study (study/ai-prs/protocol.md section 4).

Every command runs as an unprivileged user, with an allowlisted environment, in fresh network and
process namespaces. There are two modes:

  net="none"      loopback only
  net="packages"  loopback plus one HTTPS proxy that connects only to the package registries

Why not simply leave the network on for installs: in the study's workspace the machine's own proxy
adds the owner's GitHub sign-in to requests, so an install script with network access could act as
the owner. The filter below never lets a request reach github.com or its API.

Needs root (to create the namespaces and drop to the study user).
"""

from __future__ import annotations

import os
import pwd
import selectors
import signal
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import urlparse

# codeload.github.com serves archives of dependencies locked to a git commit. It only answers
# downloads, so unlike github.com and api.github.com nothing can be changed through it.
ALLOWED_HOSTS = {"registry.npmjs.org", "registry.yarnpkg.com", "npm.jsr.io", "nodejs.org",
                 "codeload.github.com"}
USER = "study"
LOCAL_PORT = 3128


def allowed(target: str) -> bool:
    """True for an exact allowlisted host on port 443, as written in a CONNECT request."""
    host, _, port = target.rpartition(":")
    return port == "443" and host.lower() in ALLOWED_HOSTS


def pump(a: socket.socket, b: socket.socket) -> None:
    sel = selectors.DefaultSelector()
    sel.register(a, selectors.EVENT_READ, b)
    sel.register(b, selectors.EVENT_READ, a)
    try:
        while True:
            for key, _ in sel.select():
                data = key.fileobj.recv(65536)  # type: ignore[union-attr]
                if not data:
                    return
                key.data.sendall(data)
    except OSError:
        return
    finally:
        a.close()
        b.close()


def read_head(s: socket.socket) -> bytes:
    data = b""
    while b"\r\n\r\n" not in data and len(data) < 65536:
        chunk = s.recv(4096)
        if not chunk:
            break
        data += chunk
    return data


class Egress:
    """The filter, outside the namespace, reached through a unix socket."""

    def __init__(self, path: Path, upstream: str | None) -> None:
        self.path = path
        self.upstream = urlparse(upstream) if upstream else None
        self.refused: list[str] = []
        path.unlink(missing_ok=True)
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.bind(str(path))
        os.chmod(path, 0o666)
        self.sock.listen(256)
        threading.Thread(target=self._accept, daemon=True).start()

    def _accept(self) -> None:
        while True:
            try:
                c, _ = self.sock.accept()
            except OSError:
                return
            threading.Thread(target=self._serve, args=(c,), daemon=True).start()

    def _serve(self, c: socket.socket) -> None:
        try:
            parts = read_head(c).split(b"\r\n", 1)[0].decode("latin1").split(" ")
            target = parts[1] if len(parts) > 1 else ""
            if parts[0] != "CONNECT" or not allowed(target):
                self.refused.append(target)
                c.sendall(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
                c.close()
                return
            host, _, port = target.rpartition(":")
            if self.upstream:
                up = socket.create_connection((self.upstream.hostname, self.upstream.port), 60)
                up.sendall(f"CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n\r\n".encode())
                head = read_head(up)
                if b" 200" not in head.split(b"\r\n", 1)[0]:
                    c.sendall(head)
                    c.close()
                    return
            else:
                up = socket.create_connection((host, int(port)), 60)
            up.settimeout(None)
            c.sendall(b"HTTP/1.1 200 Connection established\r\n\r\n")
            pump(c, up)
        except OSError:
            c.close()

    def close(self) -> None:
        self.sock.close()
        self.path.unlink(missing_ok=True)


def clean_env(home: Path, node_bin: str, extra: dict[str, str]) -> dict[str, str]:
    ca = "/etc/ssl/certs/ca-certificates.crt"
    return {"HOME": str(home), "USER": USER, "LOGNAME": USER, "SHELL": "/bin/bash",
            "LANG": "C.UTF-8", "TMPDIR": str(home / "tmp"), "CI": "true", "NO_COLOR": "1",
            "PATH": f"{node_bin}:/opt/shims:/opt/bun/node_modules/.bin:/usr/local/bin:/usr/bin:/bin",
            "HUSKY": "0", "SSL_CERT_FILE": ca, "NODE_EXTRA_CA_CERTS": ca,
            "COREPACK_ENABLE_DOWNLOAD_PROMPT": "0", "COREPACK_ENABLE_AUTO_PIN": "0",
            "COREPACK_NPM_REGISTRY": "https://registry.npmjs.org",
            # A lockfile can name a registry mirror the filter refuses. The packages are the same:
            # npm still checks each one against the lockfile's integrity hash.
            "npm_config_replace_registry_host": "always",
            "PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD": "1", "PUPPETEER_SKIP_DOWNLOAD": "1",
            "CYPRESS_INSTALL_BINARY": "0",
            "ELECTRON_SKIP_BINARY_DOWNLOAD": "1", "NX_DAEMON": "false", "NX_NO_CLOUD": "true",
            "TURBO_TELEMETRY_DISABLED": "1", "DO_NOT_TRACK": "1", **extra}


def run(cmd: list[str], cwd: Path, timeout: float, *, home: Path, net: str = "none",
        node_bin: str = "/opt/node22/bin", env: dict[str, str] | None = None,
        log_to: Path | None = None) -> tuple[int | None, str, float]:
    """Run `cmd` in the sandbox. Returns (exit code or None on timeout, output, seconds)."""
    if net not in ("none", "packages"):
        raise ValueError(f"unknown network mode {net}")
    extra = dict(env or {})
    # Offline, pnpm would try to download the version package.json pins, and fail. A file and not
    # a variable, because Turborepo passes only the variables a project lists.
    (home / ".npmrc").write_text(f"manage-package-manager-versions={'true' if net == 'packages' else 'false'}\n")
    egress = None
    sock = "-"
    if net == "packages":
        path = home / "egress.sock"
        egress = Egress(path, os.environ.get("HTTPS_PROXY"))
        sock = str(path)
        proxy = f"http://127.0.0.1:{LOCAL_PORT}"
        extra |= {"HTTPS_PROXY": proxy, "https_proxy": proxy, "npm_config_https_proxy": proxy,
                  "YARN_HTTPS_PROXY": proxy, "NODE_USE_ENV_PROXY": "1"}
    full = ["unshare", "--net", "--pid", "--fork", "--kill-child", "--mount-proc",
            sys.executable, "-I", str(Path(__file__).resolve()), "--inside", sock, *cmd]
    t0 = time.monotonic()
    p = subprocess.Popen(full, cwd=cwd, env=clean_env(home, node_bin, extra),
                         stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                         stderr=subprocess.STDOUT, text=True, errors="replace",
                         start_new_session=True)
    code: int | None
    try:
        out, _ = p.communicate(timeout=timeout)
        code = p.returncode
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, signal.SIGKILL)
        out, _ = p.communicate()
        code = None
    finally:
        if egress:
            egress.close()
    if egress and egress.refused:
        out += f"\n[sandbox] refused hosts: {', '.join(sorted(set(egress.refused)))}\n"
    if log_to:
        log_to.write_text(out)
    return code, out, time.monotonic() - t0


def inside(sock: str, cmd: list[str]) -> None:
    """Runs as root inside the new namespaces: loopback up, relay started, privileges dropped."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from netless import loopback_up

    loopback_up()
    who = pwd.getpwnam(USER)
    if sock != "-":
        server = socket.create_server(("127.0.0.1", LOCAL_PORT), backlog=256)
        if os.fork() == 0:
            drop(who)
            devnull = os.open(os.devnull, os.O_RDWR)
            for fd in (0, 1, 2):  # or the parent would wait for this copy of its output pipe
                os.dup2(devnull, fd)
            while True:
                c, _ = server.accept()
                up = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
                up.connect(sock)
                threading.Thread(target=pump, args=(c, up), daemon=True).start()
        server.close()
    drop(who)
    os.execvp(cmd[0], cmd)


def drop(who: pwd.struct_passwd) -> None:
    os.setgroups([])
    os.setgid(who.pw_gid)
    os.setuid(who.pw_uid)


if __name__ == "__main__":
    if len(sys.argv) < 4 or sys.argv[1] != "--inside":
        sys.exit("sandbox.py is a library; see ai_prs_run.py")
    inside(sys.argv[2], sys.argv[3:])
