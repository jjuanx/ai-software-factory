#!/usr/bin/env bash
set -euo pipefail

echo "== Instalando AI Software Factory + Mod nativo de Herdr =="

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# 1. Instalar CLI + prompts + UI en ~/.ai-factory
bash "$ROOT_DIR/install.sh"

# 2. Instalar mods y layout en ~/.config/herdr-app (o $HERDR_APP_HOME)
HERDR_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
MODS_DIR="$HERDR_HOME/mods"
LAYOUTS_DIR="$HERDR_HOME/layouts"

mkdir -p "$MODS_DIR" "$LAYOUTS_DIR"

for mod in factory sheet-tabs-factory; do
  mkdir -p "$MODS_DIR/$mod"
  cp -f "$ROOT_DIR/herdr-mod/$mod"/* "$MODS_DIR/$mod/"
  echo "  [mod]    $MODS_DIR/$mod"
done

cp -f "$ROOT_DIR/herdr-mod/layouts/main-factory.json" "$LAYOUTS_DIR/main-factory.json"
echo "  [layout] $LAYOUTS_DIR/main-factory.json"

# 3. Registrar atajo Ctrl+Shift+Y -> mod.open:factory en keys.json sin pisar atajos existentes
KEYS_FILE="$HERDR_HOME/keys.json"
node -e '
const fs = require("fs");
const p = process.argv[1];
let data = {};
try { if (fs.existsSync(p)) data = JSON.parse(fs.readFileSync(p, "utf8")); } catch { data = {}; }
if (!data.global || typeof data.global !== "object") data.global = {};
if (!data.global["ctrl-shift-y"]) {
  data.global["ctrl-shift-y"] = "mod.open:factory";
  fs.writeFileSync(p, JSON.stringify(data, null, 2) + "\n", "utf8");
  console.log("  [keys]   Añadido global.ctrl-shift-y -> mod.open:factory");
} else {
  console.log("  [keys]   global.ctrl-shift-y ya existía en keys.json (respetado)");
}
' "$KEYS_FILE"

# 4. Validar mods y activar layout si herdr-app está disponible
if command -v herdr-app >/dev/null 2>&1; then
  herdr-app check "$MODS_DIR/factory"
  herdr-app check "$MODS_DIR/sheet-tabs-factory"
  herdr-app do layout.switch '{"name":"main-factory"}' >/dev/null 2>&1 || true
else
  echo "  [aviso]  No se encontró 'herdr-app' en PATH. Abre Herdr y selecciona el layout 'main-factory'."
fi

echo ""
echo "Listo. Pulsa el botón [Factory] (junto a Files) o Ctrl+Shift+Y en Herdr."
