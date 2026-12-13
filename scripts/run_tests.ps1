$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Backend = Join-Path $ProjectRoot "backend"

Set-Location $Backend
& ".\.venv\Scripts\python.exe" -m pytest -v
