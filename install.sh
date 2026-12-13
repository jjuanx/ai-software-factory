#!/usr/bin/env bash
set -euo pipefail

echo "== Instalando AI Software Factory (macOS / Linux) =="

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (v20+) es obligatorio." >&2
  exit 1
fi
if ! command -v git >/dev/null 2>&1; then
  echo "Error: Git es obligatorio." >&2
  exit 1
fi

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DIR="${FACTORY_HOME:-$HOME/.ai-factory}"

if [ "$SRC_DIR" != "$TARGET_DIR" ]; then
  echo "Sincronizando archivos en $TARGET_DIR..."
  mkdir -p "$TARGET_DIR"
  cp -R "$SRC_DIR/bin" "$SRC_DIR/prompts" "$SRC_DIR/ui" "$TARGET_DIR/"
else
  echo "Instalación detectada directamente en $TARGET_DIR"
fi

chmod +x "$TARGET_DIR/bin/factory" "$TARGET_DIR/bin/factory-cli.js"

echo "Instalando dependencias de AI Factory UI..."
npm --prefix "$TARGET_DIR/ui" install

SHELL_RC="$HOME/.zshrc"
if [ "${SHELL:-}" = "/bin/bash" ] && [ ! -f "$HOME/.zshrc" ]; then
  SHELL_RC="$HOME/.bashrc"
fi

if ! grep -q '\.ai-factory/bin' "$SHELL_RC" 2>/dev/null; then
  {
    echo ''
    echo '# AI Software Factory'
    echo 'if [[ ":$PATH:" != *":$HOME/.ai-factory/bin:"* ]]; then'
    echo '  export PATH="$HOME/.ai-factory/bin:$PATH"'
    echo 'fi'
  } >> "$SHELL_RC"
  echo "Añadido ~/.ai-factory/bin a $SHELL_RC"
fi

echo ""
echo "Instalación completada. Ejecuta: factory ui"
