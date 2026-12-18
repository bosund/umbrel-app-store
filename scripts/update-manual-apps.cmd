@echo off
rem Dobbeltklik for at opdatere de manuelle apps (i dag ingen). Ekstra argumenter sendes videre, fx -DryRun.
pwsh -NoProfile -ExecutionPolicy Bypass -File "%~dp0update-manual-apps.ps1" %*
echo.
pause
