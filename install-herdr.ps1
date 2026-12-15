$ErrorActionPreference = "Stop"

Write-Host "== Instalando AI Software Factory + Mod nativo de Herdr (Windows) ==" -ForegroundColor Cyan

$RootDir = (Resolve-Path $PSScriptRoot).Path

# 1. Instalar CLI + prompts + UI en ~/.ai-factory
& (Join-Path $RootDir "install.ps1")

# 2. Instalar mods y layout en ~/.config/herdr-app (o $env:HERDR_APP_HOME)
$HerdrHome = if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $HOME ".config\herdr-app" }
$ModsDir = Join-Path $HerdrHome "mods"
$LayoutsDir = Join-Path $HerdrHome "layouts"

New-Item -ItemType Directory -Force -Path $ModsDir | Out-Null
New-Item -ItemType Directory -Force -Path $LayoutsDir | Out-Null

foreach ($modName in @("factory", "sheet-tabs-factory")) {
  $src = Join-Path $RootDir "herdr-mod\$modName"
  $dst = Join-Path $ModsDir $modName
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  Get-ChildItem -Path $src -File | ForEach-Object {
    Copy-Item -Force $_.FullName (Join-Path $dst $_.Name)
  }
  Write-Host "  [mod]    $dst"
}

$layoutSrc = Join-Path $RootDir "herdr-mod\layouts\main-factory.json"
$layoutDst = Join-Path $LayoutsDir "main-factory.json"
Copy-Item -Force $layoutSrc $layoutDst
Write-Host "  [layout] $layoutDst"

# 3. Registrar atajo Ctrl+Shift+Y -> mod.open:factory en keys.json sin pisar atajos existentes
$KeysPath = Join-Path $HerdrHome "keys.json"
node -e "
const fs = require('fs');
const p = process.argv[1];
let data = {};
try {
  if (fs.existsSync(p)) data = JSON.parse(fs.readFileSync(p, 'utf8'));
} catch {
  data = {};
}
if (!data.global || typeof data.global !== 'object') data.global = {};
if (!data.global['ctrl-shift-y']) {
  data.global['ctrl-shift-y'] = 'mod.open:factory';
  fs.writeFileSync(p, JSON.stringify(data, null, 2) + '\n', 'utf8');
  console.log('  [keys]   Añadido global.ctrl-shift-y -> mod.open:factory');
} else {
  console.log('  [keys]   global.ctrl-shift-y ya existía en keys.json (respetado)');
}
" $KeysPath

# 4. Validar mods y activar layout si herdr-app está disponible
if (Get-Command herdr-app -ErrorAction SilentlyContinue) {
  herdr-app check (Join-Path $ModsDir "factory")
  herdr-app check (Join-Path $ModsDir "sheet-tabs-factory")
  try {
    node -e "require('child_process').execFileSync('herdr-app', ['do', 'layout.switch', JSON.stringify({ name: 'main-factory' })], { stdio: 'inherit' });"
    Write-Host "  [herdr]  Layout 'main-factory' activado en Herdr." -ForegroundColor Green
  } catch {
    Write-Host "  [herdr]  Herdr no está abierto ahora; al abrirlo cambia al layout 'main-factory' o usa Ctrl+Shift+Y." -ForegroundColor Yellow
  }
} else {
  Write-Host "  [aviso]  No se encontró 'herdr-app' en PATH. Abre Herdr y selecciona el layout 'main-factory'." -ForegroundColor Yellow
}

Write-Host ""
Write-Host "Listo. Pulsa el botón [Factory] (arriba a la derecha, junto a Files) o Ctrl+Shift+Y en Herdr." -ForegroundColor Green
