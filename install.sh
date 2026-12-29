#!/bin/sh
# Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
# vaseo installer for macOS and Linux. Run with --help for usage.
set -eu

REPO="inhesrom/vaseo"
API_URL="${VASEO_API_URL:-https://api.github.com/repos/$REPO}"
BASE_URL="${VASEO_BASE_URL:-https://github.com/$REPO/releases}"
VERSION="${VASEO_VERSION:-latest}"
PREFIX="${VASEO_PREFIX:-}"
TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"
UNINSTALL=0
PRINT_LATEST=0

say() { printf '%s\n' "$*"; }
err() { printf 'vaseo install: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'USAGE'
vaseo installer (macOS and Linux)

  -v, --version <x.y.z>   install a specific version  (VASEO_VERSION, default: latest)
  -p, --prefix <path>     install under this folder   (VASEO_PREFIX, default: ~/.local)
      --uninstall         remove what was installed
      --print-latest      print the latest version and exit; installs nothing
  -h, --help              this text

Installs <prefix>/bin/vaseo and <prefix>/share/vaseo. The download is checked against the
release's checksums.txt first. While the repository is private, set GH_TOKEN to a GitHub
token that can read it; without that, the GitHub CLI's login is used if there is one.
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    -v|--version) [ $# -ge 2 ] || err "$1 needs a value"; VERSION="$2"; shift 2 ;;
    -p|--prefix) [ $# -ge 2 ] || err "$1 needs a value"; PREFIX="$2"; shift 2 ;;
    --uninstall) UNINSTALL=1; shift ;;
    --print-latest) PRINT_LATEST=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) err "unknown option: $1 (try --help)" ;;
  esac
done

[ -n "$PREFIX" ] || PREFIX="${HOME:?HOME is not set}/.local"
BIN="$PREFIX/bin/vaseo"
SHARE="$PREFIX/share/vaseo"

if [ "$UNINSTALL" = 1 ]; then
  rm -rf "$BIN" "$SHARE/web" "$SHARE/LICENSE" "$SHARE/NOTICE" "$SHARE/THIRD_PARTY_LICENSES.txt"
  rmdir "$SHARE" 2>/dev/null || true
  say "Removed vaseo from $PREFIX. Settings stay in ~/.config/vaseo."
  exit 0
fi

case "$(uname -s)" in
  Darwin) OS=darwin ;;
  Linux) OS=linux ;;
  *) err "unsupported operating system: $(uname -s)" ;;
esac
case "$(uname -m)" in
  x86_64|amd64) ARCH=x64 ;;
  arm64|aarch64) ARCH=arm64 ;;
  *) err "unsupported CPU architecture: $(uname -m)" ;;
esac
# An x64 shell on Apple Silicon (Rosetta) should still get the native build.
if [ "$OS" = darwin ] && [ "$ARCH" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then
  ARCH=arm64
fi
if [ "$OS" = linux ] && (ldd --version 2>&1 || true) | grep -qi musl; then
  err "this Linux uses musl libc; the release binary needs glibc"
fi

command -v curl >/dev/null 2>&1 || err "need curl"
if [ -z "$TOKEN" ] && command -v gh >/dev/null 2>&1; then TOKEN="$(gh auth token 2>/dev/null || true)"; fi

ASSET="vaseo-$OS-$ARCH.tar.gz"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
trap 'exit 1' INT TERM

# The token goes in through stdin, so it never shows up in the process list. curl drops the
# header when GitHub redirects to its storage host.
api() { # <accept> <url> <file>
  printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" | curl -fsSL --retry 3 -K - -H "Accept: $1" -o "$3" "$2"
}
# A private repository serves release files only through the API, by asset id.
asset_url() {
  tr ',' '\n' < "$TMP/release.json" | awk -F'"' -v want="$1" '
    { for (i = 2; i < NF; i++) {
        if ($i == "url" && $(i + 2) ~ /\/releases\/assets\/[0-9]+$/) url = $(i + 2)
        if ($i == "name" && $(i + 2) == want) { print url; exit }
    } }'
}
fetch() { # <name>
  if [ -n "$TOKEN" ]; then
    url="$(asset_url "$1")"
    [ -n "$url" ] || err "this release has no $1"
    api application/octet-stream "$url" "$TMP/$1" || err "download failed: $1"
  else
    curl -fsSL --retry 3 -o "$TMP/$1" "$FILES/$1" ||
      err "download failed: $FILES/$1 (if the repository is private, set GH_TOKEN)"
  fi
}

# `vaseo update` asks this first, so the lookup and its token handling live only here.
if [ "$PRINT_LATEST" = 1 ]; then
  if [ -n "$TOKEN" ]; then
    api application/vnd.github+json "$API_URL/releases/latest" "$TMP/release.json" ||
      err "could not look up the latest release (is there a network, and can the token read $REPO?)"
    TAG="$(tr ',' '\n' < "$TMP/release.json" | awk -F'"' '$2 == "tag_name" { print $4; exit }')"
  else
    # The public page redirects to .../releases/tag/v<version>.
    PAGE="$(curl -fsSL --retry 3 -o /dev/null -w '%{url_effective}' "$BASE_URL/latest")" ||
      err "could not look up the latest release (if the repository is private, set GH_TOKEN)"
    TAG="$(printf '%s\n' "$PAGE" | sed -n 's|.*/tag/||p')"
  fi
  [ -n "$TAG" ] || err "could not tell the latest version from the answer"
  say "${TAG#v}"
  exit 0
fi

if [ "$VERSION" = latest ]; then
  RELEASE="$API_URL/releases/latest"; FILES="$BASE_URL/latest/download"
else
  RELEASE="$API_URL/releases/tags/v${VERSION#v}"; FILES="$BASE_URL/download/v${VERSION#v}"
fi

say "Installing vaseo ($VERSION) for $OS-$ARCH"
if [ -n "$TOKEN" ]; then
  api application/vnd.github+json "$RELEASE" "$TMP/release.json" || err "release not found: $VERSION (or the token cannot read $REPO)"
fi
fetch "$ASSET"
fetch checksums.txt

if command -v sha256sum >/dev/null 2>&1; then GOT="$(sha256sum "$TMP/$ASSET" | cut -d' ' -f1)"
elif command -v shasum >/dev/null 2>&1; then GOT="$(shasum -a 256 "$TMP/$ASSET" | cut -d' ' -f1)"
else err "need sha256sum or shasum to check the download"
fi
WANT="$(awk -v f="$ASSET" '$2 == f { print $1 }' "$TMP/checksums.txt")"
[ -n "$WANT" ] || err "$ASSET is not listed in checksums.txt"
[ "$WANT" = "$GOT" ] || err "checksum mismatch for $ASSET; nothing was installed"

mkdir "$TMP/new"
tar -xzf "$TMP/$ASSET" -C "$TMP/new" || err "could not unpack $ASSET"
"$TMP/new/bin/vaseo" --version >/dev/null 2>&1 || err "the binary does not run on this machine; nothing was installed"

mkdir -p "$PREFIX/bin" "$SHARE" || err "cannot write to $PREFIX; pass --prefix <path>"
# Copy everything next to the old install before touching it: a full disk or a read-only folder
# then leaves that one working. The moves after it never leave a half-written binary.
trap 'rm -rf "$TMP" "$BIN.new" "$SHARE/.new"' EXIT
rm -rf "$SHARE/.new"
{ cp "$TMP/new/bin/vaseo" "$BIN.new" && cp -R "$TMP/new/share/vaseo" "$SHARE/.new"; } ||
  err "cannot write to $PREFIX; nothing was installed"
rm -rf "$SHARE/web"
mv -f "$SHARE/.new/"* "$SHARE/"
mv -f "$BIN.new" "$BIN"

say "Installed $("$BIN" --version) to $BIN"
case ":$PATH:" in
  *":$PREFIX/bin:"*) ;;
  *) say "$PREFIX/bin is not on your PATH; add it in your shell's startup file." ;;
esac
