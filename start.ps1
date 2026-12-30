$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    pnpm start
    if ($LASTEXITCODE -ne 0) { throw "VTT start failed ($LASTEXITCODE)." }
} finally {
    Pop-Location
}
