# Clean Image Saver — Chrome Web Store Release Packager
# Packages only runtime extension files (excludes .git, README, PRIVACY, LICENSE, dist, etc.)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$Root = $PSScriptRoot
$ManifestPath = Join-Path $Root "manifest.json"

if (-not (Test-Path $ManifestPath)) {
    Write-Error "manifest.json not found in $Root. Run this script from the repository root."
    exit 1
}

$Manifest = Get-Content $ManifestPath -Raw | ConvertFrom-Json
$Version = $Manifest.version
if (-not $Version) { $Version = "0.0.0" }

$DistDir = Join-Path $Root "dist"
if (-not (Test-Path $DistDir)) {
    New-Item -ItemType Directory -Path $DistDir | Out-Null
}

$ZipName = "clean-image-saver-v$Version-cws.zip"
$OutZip = Join-Path $DistDir $ZipName
$TempStage = Join-Path ([System.IO.Path]::GetTempPath()) ("clean-image-saver-stage-" + [guid]::NewGuid().ToString("N"))

New-Item -ItemType Directory -Path $TempStage | Out-Null

# Runtime files required by Chrome Web Store
$IncludeItems = @(
    "manifest.json",
    "background.js",
    "url-upgrader.js",
    "blob-store.js",
    "offscreen.html",
    "offscreen.js",
    "picker.js",
    "popup.html",
    "popup.css",
    "popup.js",
    "icons"
)

try {
    foreach ($item in $IncludeItems) {
        $src = Join-Path $Root $item
        if (Test-Path $src) {
            Copy-Item -Path $src -Destination $TempStage -Recurse -Force
        } else {
            Write-Error "Missing expected runtime item: $item"
            exit 1
        }
    }

    if (Test-Path $OutZip) {
        Remove-Item $OutZip -Force
    }

    Compress-Archive -Path (Join-Path $TempStage "*") -DestinationPath $OutZip -CompressionLevel Optimal
    Write-Host ""
    Write-Host "Packaged Chrome Web Store release:" -ForegroundColor Green
    Write-Host "  $OutZip" -ForegroundColor Cyan
    Write-Host ""
}
finally {
    if (Test-Path $TempStage) {
        Remove-Item $TempStage -Recurse -Force
    }
}
