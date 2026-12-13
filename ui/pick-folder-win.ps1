param(
  [string]$InitialDir = ""
)

Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()

$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = "Selecciona la carpeta del proyecto (entra en la carpeta y pulsa Abrir)"
$dialog.Filter = "Carpetas|*.none"
$dialog.ValidateNames = $false
$dialog.CheckFileExists = $false
$dialog.CheckPathExists = $true
$dialog.FileName = "Seleccionar carpeta"

if ($InitialDir -and (Test-Path -LiteralPath $InitialDir -PathType Container)) {
  $dialog.InitialDirectory = $InitialDir
}

$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.Width = 1
$owner.Height = 1
$owner.Opacity = 0

try {
  $result = $dialog.ShowDialog($owner)
  if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $dialog.FileName) {
    $picked = $dialog.FileName
    if (-not (Test-Path -LiteralPath $picked -PathType Container)) {
      $picked = [System.IO.Path]::GetDirectoryName($picked)
    }
    if ($picked) {
      [Console]::Out.Write($picked)
    }
  }
} finally {
  $owner.Dispose()
  $dialog.Dispose()
}
