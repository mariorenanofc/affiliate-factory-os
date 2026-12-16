$ErrorActionPreference = "Stop"
$apiDir = Join-Path $PSScriptRoot "..\services\intelligence-api"
Set-Location $apiDir
& "$apiDir\.venv\Scripts\uvicorn.exe" app.main:app --host 0.0.0.0 --port 8000 --reload
