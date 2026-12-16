@echo off
title Affiliate Factory OS
echo ========================================================
echo   Iniciando Affiliate Factory OS...
echo   - Motor Python: http://127.0.0.1:8000
echo   - Painel Web:   http://localhost:3000
echo   - Ollama Local: http://127.0.0.1:11434
echo ========================================================
echo.

cd /d "%~dp0"

REM Garante que o servidor do Ollama esteja ativo (sem erro se nao instalado)
where ollama >nul 2>nul
if %errorlevel%==0 (
  powershell -NoProfile -Command "try { Invoke-WebRequest -Uri 'http://127.0.0.1:11434/api/tags' -UseBasicParsing -TimeoutSec 1 | Out-Null; exit 0 } catch { exit 1 }"
  if errorlevel 1 (
    start "Affiliate Factory - Ollama" /MIN cmd /c "ollama serve"
  )
)

REM Inicia o Motor Python em uma janela minimizada
start "Affiliate Factory - Motor Python" /MIN cmd /c "cd /d "%~dp0services\intelligence-api" && .venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000"

REM Inicia o Cockpit Web Next.js em uma janela minimizada
start "Affiliate Factory - Painel Web" /MIN cmd /c "cd /d "%~dp0apps\web-cockpit" && npm run dev"

echo Aguardando o painel ficar pronto para abrir o navegador...
powershell -NoProfile -Command "for ($i=0; $i -lt 30; $i++) { try { $r = Invoke-WebRequest -Uri 'http://localhost:3000' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { break } } catch {}; Start-Sleep -Seconds 1 }"

start "" "http://localhost:3000"
echo.
echo Pronto! O navegador foi aberto em http://localhost:3000.
echo ========================================================
echo   Quando terminar de usar a plataforma, pressione
echo   QUALQUER TECLA aqui para encerrar tudo (Python, Web e Ollama).
echo ========================================================
pause >nul
call "%~dp0encerrar-plataforma.bat"
