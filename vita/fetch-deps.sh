#!/bin/sh
# Baixa dependências nativas (clones rasos e idempotentes) em vita/third_party/
# e registra os SHAs exatos em vita/third_party/VERSIONS.txt.
set -eu

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TP_DIR="$ROOT_DIR/vita/third_party"
mkdir -p "$TP_DIR"

clone_repo() {
  name="$1"
  url="$2"
  ref="${3:-}"
  dest="$TP_DIR/$name"
  if [ -d "$dest/.git" ]; then
    echo "[deps] $name já existe em $dest"
    return
  fi
  echo "[deps] Clonando $name ($url)..."
  if [ -n "$ref" ]; then
    git clone --depth 1 --branch "$ref" "$url" "$dest"
  else
    git clone --depth 1 "$url" "$dest"
  fi
}

# quickjs-ng: tenta tag v0.10.1; se não existir, pega a v0.10.x mais recente
if [ ! -d "$TP_DIR/quickjs/.git" ]; then
  QJS_URL="https://github.com/quickjs-ng/quickjs.git"
  if git ls-remote --tags "$QJS_URL" "refs/tags/v0.10.1" | grep -q "v0.10.1"; then
    QJS_REF="v0.10.1"
  else
    QJS_REF="$(git ls-remote --tags --sort=-v:refname "$QJS_URL" "refs/tags/v0.10.*" | awk -F/ 'NR==1 {print $NF}' | sed 's/\^{}//')"
    [ -n "$QJS_REF" ] || QJS_REF="master"
  fi
  clone_repo "quickjs" "$QJS_URL" "$QJS_REF"
else
  echo "[deps] quickjs já existe em $TP_DIR/quickjs"
fi

clone_repo "nanovg" "https://github.com/memononen/nanovg.git" "master"
clone_repo "soloud" "https://github.com/jarikomppa/soloud.git" "master"
SOLOUD_PATCH="$ROOT_DIR/vita/patches/soloud-wavstream-seek.patch"
if [ -f "$SOLOUD_PATCH" ]; then
  if git -C "$TP_DIR/soloud" apply --reverse --check "$SOLOUD_PATCH" >/dev/null 2>&1; then
    echo "[deps] soloud patch já aplicado"
  else
    echo "[deps] Aplicando soloud-wavstream-seek.patch..."
    git -C "$TP_DIR/soloud" apply "$SOLOUD_PATCH"
  fi
fi
clone_repo "stb"    "https://github.com/nothings/stb.git"    "master"

# Registra os commits exatos baixados
VERSIONS_FILE="$TP_DIR/VERSIONS.txt"
: > "$VERSIONS_FILE"
for repo in quickjs nanovg soloud stb; do
  sha="$(git -C "$TP_DIR/$repo" rev-parse HEAD)"
  ref="$(git -C "$TP_DIR/$repo" describe --tags --always 2>/dev/null || echo unknown)"
  printf "%-10s %s (%s)\n" "$repo" "$sha" "$ref" >> "$VERSIONS_FILE"
done

echo "[deps] Concluído. Versões gravadas em $VERSIONS_FILE:"
cat "$VERSIONS_FILE"
