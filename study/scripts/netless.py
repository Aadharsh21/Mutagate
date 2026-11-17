#!/usr/bin/env python3
"""Run a command with no network except loopback.

Meant to be started inside a fresh network namespace (`unshare -rn python3 netless.py CMD...`).
A new namespace has only `lo`, and it starts DOWN, which breaks test runners that talk to their
own worker processes over 127.0.0.1 (StrykerJS does). This brings `lo` up with one ioctl, so the
workspace needs no `ip` binary, then replaces itself with the command.
"""

import fcntl
import os
import socket
import struct
import sys

SIOCGIFFLAGS = 0x8913
SIOCSIFFLAGS = 0x8914
IFF_UP = 0x1


def loopback_up() -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        ifreq = struct.pack("16sh14x", b"lo", 0)
        flags = struct.unpack("16sh14x", fcntl.ioctl(s, SIOCGIFFLAGS, ifreq))[1]
        fcntl.ioctl(s, SIOCSIFFLAGS, struct.pack("16sh14x", b"lo", flags | IFF_UP))


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("usage: unshare -rn python3 netless.py CMD [ARGS...]")
    loopback_up()
    os.execvp(sys.argv[1], sys.argv[1:])
