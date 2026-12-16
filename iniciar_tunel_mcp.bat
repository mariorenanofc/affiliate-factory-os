@echo off
title Affiliate Factory OS - Tunel HTTPS (MCP)
echo Iniciando tunel HTTPS publico para a porta 8000 (/mcp)...
echo Copie o link https://....trycloudflare.com que aparecer abaixo e adicione /mcp?token=SEU_TOKEN no Muse ou Claude!
echo.
"C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --url http://127.0.0.1:8000 --protocol http2 --no-autoupdate
pause
