param(
  [string]$ProjectId = "",
  [string]$Region = "us-central1",
  [string]$ServiceName = "affiliate-factory-media-worker"
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command gcloud -ErrorAction SilentlyContinue)) {
  Write-Error "Google Cloud CLI (gcloud) não encontrado. Instale em https://cloud.google.com/sdk/docs/install"
}

if (-not $ProjectId) {
  $ProjectId = (gcloud config get-value project 2>$null).Trim()
}
if (-not $ProjectId) {
  $ProjectId = Read-Host "Informe o Project ID do Google Cloud (o mesmo do Google Drive)"
}

$DbUrl = $env:DATABASE_URL
if (-not $DbUrl) {
  $EnvLocal = Join-Path $PSScriptRoot "..\..\.env.local"
  if (Test-Path $EnvLocal) {
    foreach ($line in Get-Content $EnvLocal) {
      if ($line -match '^\s*DATABASE_URL\s*=\s*(.+)$') {
        $DbUrl = $Matches[1].Trim().Trim('"').Trim("'")
        break
      }
    }
  }
}
if (-not $DbUrl) {
  $DbUrl = Read-Host "Cole a DATABASE_URL do Neon (postgresql://...)"
}

Write-Host "Fazendo deploy do Media Worker ($ServiceName) com 2GiB RAM em $ProjectId ($Region)..." -ForegroundColor Cyan

gcloud run deploy $ServiceName `
  --source "$PSScriptRoot" `
  --project $ProjectId `
  --region $Region `
  --platform managed `
  --allow-unauthenticated `
  --memory 2Gi `
  --cpu 2 `
  --min-instances 0 `
  --max-instances 2 `
  --timeout 300 `
  --set-env-vars "DATABASE_URL=$DbUrl"

$Url = (gcloud run services describe $ServiceName --project $ProjectId --region $Region --format "value(status.url)").Trim()
Write-Host ""
Write-Host "Deploy concluido! URL do Media Worker:" -ForegroundColor Green
Write-Host "  $Url" -ForegroundColor Yellow
Write-Host ""
Write-Host "Proximos 2 passos:" -ForegroundColor Cyan
Write-Host "  1. No Render (affiliate-factory-api -> Environment): adicione MEDIA_WORKER_URL=$Url"
Write-Host "  2. Na Vercel (Environment Variables): adicione NEXT_PUBLIC_MEDIA_WORKER_URL=$Url e faca Redeploy"
