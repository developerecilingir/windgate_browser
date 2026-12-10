$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Error "Node.js 20 or newer is required: https://nodejs.org"; exit 1 }
npm install --no-audit --no-fund
npm run build
node dist/cli.js setup @args
