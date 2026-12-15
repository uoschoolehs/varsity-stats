@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update.ps1"
type "%~dp0update.log" | more
