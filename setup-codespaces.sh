#!/usr/bin/env bash
set -euo pipefail

if ! command -v apt-get >/dev/null; then
  echo "Este instalador es para Debian/Ubuntu (GitHub Codespaces)."
  exit 1
fi

sudo apt-get update
packages=(ca-certificates fonts-liberation libc6 libcairo2 libdbus-1-3 libexpat1 libfontconfig1 libgbm1 libgcc-s1 libnspr4 libnss3 libpango-1.0-0 libpangocairo-1.0-0 libstdc++6 libx11-6 libx11-xcb1 libxcb1 libxcomposite1 libxcursor1 libxdamage1 libxext6 libxfixes3 libxi6 libxrandr2 libxrender1 libxss1 libxtst6 libdrm2 libxkbcommon0)
pick() {
  local pkg candidate
  for pkg in "$@"; do
    candidate=$(apt-cache policy "$pkg" | awk '/Candidate:/ {print $2; exit}')
    if [[ -n "$candidate" && "$candidate" != "(none)" ]]; then
      packages+=("$pkg")
      return
    fi
  done
  echo "No se encontró un paquete compatible: $*" >&2
  exit 1
}
# Ubuntu/Debian recientes cambiaron varias bibliotecas a nombres t64.
pick libatk1.0-0t64 libatk1.0-0
pick libatk-bridge2.0-0t64 libatk-bridge2.0-0
pick libasound2t64 libasound2
pick libcups2t64 libcups2
pick libglib2.0-0t64 libglib2.0-0
pick libgtk-3-0t64 libgtk-3-0
pick libatspi2.0-0t64 libatspi2.0-0

sudo apt-get install -y --no-install-recommends "${packages[@]}"
echo "Dependencias de Chromium instaladas. Ejecuta npm start."
