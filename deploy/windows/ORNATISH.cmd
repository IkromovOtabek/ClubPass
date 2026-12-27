@echo off
rem ClubPass glavniy server: administrator huquqini so'rab, install.ps1 ni ishga tushiradi
powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile -NoExit -ExecutionPolicy Bypass -File \"%~dp0install.ps1\"'"
