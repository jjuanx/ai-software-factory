$ErrorActionPreference = "Stop"

Write-Host "== Instalando AI Software Factory en Windows ==" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js (v20+) es obligatorio. Descárgalo desde https://nodejs.org/"
  exit 1
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Error "Git para Windows es obligatorio. Descárgalo desde https://git-scm.com/download/win"
  exit 1
}

$SourceDir = (Resolve-Path $PSScriptRoot).Path
$TargetDir = Join-Path $HOME ".ai-factory"

if ($SourceDir -ne $TargetDir) {
  Write-Host "Copiando archivos a $TargetDir ..."
  New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
  foreach ($folder in @("bin", "prompts", "ui")) {
    $src = Join-Path $SourceDir $folder
    $dst = Join-Path $TargetDir $folder
    if (Test-Path $dst) { Remove-Item -Recurse -Force $dst }
    Copy-Item -Recurse -Force $src $dst
  }
} else {
  Write-Host "Detectada instalación directa en $TargetDir"
}

$UiDir = Join-Path $TargetDir "ui"
Write-Host "Instalando dependencias de la interfaz web..."
npm --prefix $UiDir install

$BinDir = Join-Path $TargetDir "bin"
$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not $UserPath) { $UserPath = "" }

$PathParts = $UserPath -split ";" | Where-Object { $_ -ne "" }
if ($PathParts -notcontains $BinDir) {
  $NewPath = (($PathParts + $BinDir) -join ";")
  [Environment]::SetEnvironmentVariable("Path", $NewPath, "User")
  Write-Host "Añadido $BinDir al PATH de tu usuario de Windows." -ForegroundColor Green
} else {
  Write-Host "$BinDir ya estaba configurado en tu PATH."
}

if (($env:Path -split ";") -notcontains $BinDir) {
  $env:Path = "$BinDir;$env:Path"
}

Write-Host ""
Write-Host "Instalacion completada con exito." -ForegroundColor Green
Write-Host "Ejecuta ahora:  factory ui" -ForegroundColor Yellow
