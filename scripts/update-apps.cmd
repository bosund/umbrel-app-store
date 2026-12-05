@echo off
rem Dobbeltklik for at opdatere appene. Ekstra argumenter sendes videre, fx -DryRun.
pwsh -NoProfile -ExecutionPolicy Bypass -File "%~dp0update-apps.ps1" %*
echo.
pause
