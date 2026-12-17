# Start Debrecen Environmental Intelligence without Docker (Windows PowerShell 5.1+ / PowerShell 7).
# Requirements: Python 3.11+ and Node.js 20+ on PATH. Usage:  .\scripts\start-local.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$venvPython = Join-Path $root ".venv\Scripts\python.exe"
if (-not (Test-Path $venvPython)) {
    $py = $null
    foreach ($candidate in @("py -3.12", "py -3.11", "python")) {
        try {
            $exe, $args0 = $candidate.Split(" ", 2)
            $ver = & $exe $args0 -c "import sys; print(sys.version_info >= (3, 11))" 2>$null
            if ($ver -eq "True") { $py = $candidate; break }
        } catch { }
    }
    if (-not $py) { throw "Python 3.11 or newer was not found on PATH." }
    Write-Host "Creating virtual environment with $py"
    $exe, $args0 = $py.Split(" ", 2)
    & $exe $args0 -m venv .venv
}

Write-Host "Installing backend dependencies"
& $venvPython -m pip install --disable-pip-version-check -q -r backend\requirements.txt
if ($LASTEXITCODE -ne 0) { throw "pip install failed" }

Write-Host "Building frontend"
Push-Location frontend
if (-not (Test-Path node_modules)) { npm ci --no-audit --no-fund; if ($LASTEXITCODE -ne 0) { throw "npm ci failed" } }
npm run build
if ($LASTEXITCODE -ne 0) { throw "frontend build failed" }
Pop-Location

$port = if ($env:DEI_PORT) { $env:DEI_PORT } else { "8000" }
Write-Host "Starting on http://localhost:$port (first start imports public data, about 1-3 minutes)"
& $venvPython -m uvicorn app.main:create_app --factory --app-dir backend --host 127.0.0.1 --port $port
