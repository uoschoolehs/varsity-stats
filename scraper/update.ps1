# Scrapes Hudl and uploads to Firebase. Run by the "EHS Stats Update" scheduled task (see README).
Set-Location $PSScriptRoot
$cookieFile = Join-Path $PSScriptRoot 'hudl-cookie.txt'
"`n=== $(Get-Date) ===" | Out-File update.log -Append
if (-not (Test-Path $cookieFile)) { 'hudl-cookie.txt is missing' | Out-File update.log -Append; exit 1 }
$env:HUDL_COOKIE = (Get-Content $cookieFile -Raw).Trim()
node hudl-scrape.js 70786 3617996 ehs-2026-27 *>> update.log
