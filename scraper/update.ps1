# Scrapes Hudl and uploads to Firebase. Run hidden by the "EHS Stats Update" task (install.bat sets it up).
Set-Location $PSScriptRoot
$log = Join-Path $PSScriptRoot 'update.log'
"`n=== $(Get-Date) ===" | Out-File $log -Append

# Cookie: read it straight from Zen; fall back to a pasted hudl-cookie.txt if that fails.
$cookie = (& node --no-warnings get-cookie.js 2>> $log)
if ($LASTEXITCODE -ne 0 -or -not $cookie) {
  $file = Join-Path $PSScriptRoot 'hudl-cookie.txt'
  if (Test-Path $file) { $cookie = (Get-Content $file -Raw).Trim(); 'Using hudl-cookie.txt' | Out-File $log -Append }
  else { 'No cookie: open hudl.com in Zen and log in.' | Out-File $log -Append; exit 1 }
}
$env:HUDL_COOKIE = $cookie
& node hudl-scrape.js 70786 3617996 ehs-2026-27 *>> $log
