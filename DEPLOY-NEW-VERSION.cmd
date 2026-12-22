@echo off
title Stylo7 IMS - install new version
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy-update.ps1
echo.
pause
