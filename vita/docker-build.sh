#!/bin/sh
# Compila o homebrew pardo-kidd.vpk usando o container oficial vitasdk/vitasdk.
set -eu

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

docker run --rm --platform linux/amd64 \
  -v "$ROOT_DIR":/work -w /work \
  vitasdk/vitasdk sh -c '
    set -eu
    if [ ! -f "$VITASDK/arm-vita-eabi/lib/libvitaGL.a" ]; then
      echo "[vita] Instalando dependências via vdpm (vitaGL, vitashark, mathneon, SceShaccCgExt)..."
      vdpm install vitaGL vitashark mathneon SceShaccCgExt
    fi
    cmake -S vita -B vita/build -DCMAKE_BUILD_TYPE=Release
    cmake --build vita/build -j4
    echo "[vita] VPK gerado:"
    ls -lh vita/build/pardo-kidd.vpk
  '
