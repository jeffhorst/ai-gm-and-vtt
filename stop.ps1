$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    pnpm stop
    if ($LASTEXITCODE -ne 0) { throw "VTT stop failed ($LASTEXITCODE)." }
} finally {
    Pop-Location
}
