$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

Write-Host "Iniciando Microservico Python (Intelligence & Media API na porta 8000)..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", "$PSScriptRoot\start-api.ps1"

Write-Host "Iniciando Cockpit Web Next.js + Remotion (porta 3000)..." -ForegroundColor Green
Set-Location (Join-Path $root "apps\web-cockpit")
npm run dev
