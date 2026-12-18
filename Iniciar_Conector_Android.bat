@echo off
title Affiliate Factory - Conector Android Local (ADB + scrcpy)
cd /d "%~dp0"
if exist "services\intelligence-api\.venv\Scripts\python.exe" (
    "services\intelligence-api\.venv\Scripts\python.exe" scripts\android_local_agent.py
) else (
    python scripts\android_local_agent.py
)
pause
