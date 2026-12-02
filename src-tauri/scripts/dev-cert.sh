#!/bin/bash
# One-time developer setup: create a stable self-signed code-signing identity
# in the login keychain. An ad-hoc build gets a new signature on every compile,
# and macOS treats that as a new application, so it forgets every "Always
# Allow" the user gave a keychain item. Signing dev builds with one fixed
# identity keeps the grant across rebuilds.
#
# Run once per machine:  ./scripts/dev-cert.sh
# Re-run only if the identity is removed from the keychain.
set -euo pipefail

identity=${1:-KatCPT Dev}
keychain="$HOME/Library/Keychains/login.keychain-db"
# Moved through a throwaway PKCS#12; the password exists only inside this
# script's lifetime and only guards the file, never the keychain item.
pass=${KATCPT_DEV_CERT_PASSWORD:-katcpt-dev}

if security find-identity -v -p codesigning 2>/dev/null | grep -q "\"$identity\""; then
  echo "signing identity already present: $identity"
  exit 0
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
  -keyout "$tmp/key.pem" -out "$tmp/cert.pem" \
  -subj "/CN=$identity" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,digitalSignature" \
  -addext "extendedKeyUsage=critical,codeSigning"
# OpenSSL 3 exports a PKCS#12 that macOS cannot verify unless the legacy
# algorithms are requested; LibreSSL has no such flag and is compatible as-is.
legacy=()
if openssl pkcs12 -export -help 2>&1 | grep -q -- "-legacy"; then
  legacy=(-legacy)
fi
openssl pkcs12 "${legacy[@]}" -export -inkey "$tmp/key.pem" -in "$tmp/cert.pem" \
  -out "$tmp/identity.p12" -passout "pass:$pass"

# -A lets codesign use the key without a per-signing prompt; the identity only
# signs local dev builds.
security import "$tmp/identity.p12" -k "$keychain" -P "$pass" \
  -T /usr/bin/codesign -A
security add-trusted-cert -r trustRoot -p codeSign -k "$keychain" "$tmp/cert.pem"

echo "created signing identity: $identity"
security find-identity -v -p codesigning | grep "$identity"
