#!/bin/bash
# Cargo runner for dev builds: sign the app binary with the stable "KatCPT
# Dev" identity before launching it. A stable signature is what lets macOS
# remember a keychain grant across rebuilds; without the identity the binary
# keeps the ad-hoc signature cargo just made, so nothing else changes.
#
# The runner also sees test binaries, so anything that is not the app binary
# is executed untouched.
set -euo pipefail

binary=${1:?usage: dev-sign.sh <binary> [args...]}
shift || true

if [[ $(basename "$binary") != "KatCPT" ]]; then
  exec "$binary" "$@"
fi

identity=${KATCPT_DEV_SIGN_IDENTITY:-KatCPT Dev}
if security find-identity -v -p codesigning 2>/dev/null | grep -q "\"$identity\""; then
  if ! codesign --force --sign "$identity" "$binary" >/dev/null; then
    echo "error: dev signing failed for $binary with \"$identity\"" >&2
    exit 1
  fi
else
  echo "warning: signing identity \"$identity\" not found; launching the ad-hoc build" >&2
fi

exec "$binary" "$@"
