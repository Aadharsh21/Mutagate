#!/usr/bin/env bash
# Runs a command that touches downloaded code: no network, no environment from this machine, and only $1 is writable.
#   ./sandbox.sh <writable folder> <command> [args]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="$(realpath "$1")"; shift
node_dir="$(dirname "$(realpath "$(command -v node)")")"
tools="${OSS_CAD:-/opt/oss/oss-cad-suite}"
args=(--unshare-all --die-with-parent --new-session --clearenv --cap-drop ALL
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --ro-bind /etc/alternatives /etc/alternatives
  --dev /dev --proc /proc --tmpfs /tmp --ro-bind "$here" "$here" --ro-bind "$(dirname "$node_dir")" "$(dirname "$node_dir")"
  --ro-bind "$tools" "$tools" --bind "$work" "$work" --chdir "$work"
  --setenv PATH "$node_dir:/usr/bin:/bin" --setenv HOME /nonexistent --setenv LANG C.UTF-8
  --setenv YOSYS "$tools/bin/yosys" --setenv YOSYS_ABC "$tools/bin/yosys-abc" --setenv JOBS "${JOBS:-4}" --setenv WORK "$work" --setenv CHANGES "${CHANGES:-$here/changes.json}")
exec bwrap "${args[@]}" "$@"
