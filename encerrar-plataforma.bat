@echo off
title Encerrando Affiliate Factory OS...
echo Encerrando Motor Python (8000), Painel Web (3000) e Ollama (11434)...

powershell -NoProfile -Command ^
  "$ports = @(8000, 3000, 11434); " ^
  "foreach ($p in $ports) { " ^
  "  Get-NetTCPConnection -LocalPort $p -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { " ^
  "    if ($_ -gt 4) { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue } " ^
  "  } " ^
  "}; " ^
  "Get-Process -Name 'ollama*' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue"

echo.
echo Tudo encerrado com seguranca! Memoria liberada.
timeout /t 2 >nul
