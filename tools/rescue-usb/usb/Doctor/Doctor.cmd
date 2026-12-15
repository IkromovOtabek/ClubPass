@echo off
rem Rescue Doctor: administrator huquqi bilan PowerShell skriptini ishga tushiradi.
chcp 65001 >nul
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Doctor.ps1" %*
pause
