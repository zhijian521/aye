param(
    [Parameter(Mandatory)]
    [string] $SourceDirectory
)

$ErrorActionPreference = 'Stop'
$source = (Resolve-Path -LiteralPath $SourceDirectory).Path
$destination = Join-Path $PSScriptRoot '../../src-tauri/models/chat-ncnn'
$files = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'resources.json') -Raw | ConvertFrom-Json

foreach ($name in $files) {
    $inputFile = Join-Path $source $name
    if (-not (Test-Path -LiteralPath $inputFile -PathType Leaf) -or (Get-Item -LiteralPath $inputFile).Length -eq 0) {
        throw "Missing or empty OCR resource: $name"
    }
}

New-Item -ItemType Directory -Path $destination -Force | Out-Null
foreach ($name in $files) {
    $inputFile = Join-Path $source $name
    $outputFile = Join-Path $destination $name
    if ((Test-Path -LiteralPath $outputFile -PathType Leaf) -and
        (Get-FileHash -LiteralPath $inputFile).Hash -eq (Get-FileHash -LiteralPath $outputFile).Hash) {
        continue
    }
    Copy-Item -LiteralPath $inputFile -Destination $outputFile -Force
}
