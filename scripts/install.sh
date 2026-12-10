#!/usr/bin/env sh
set -e
cd "$(dirname "$0")/.."
command -v node >/dev/null 2>&1 || { echo "Node.js 20 or newer is required: https://nodejs.org"; exit 1; }
npm install --no-audit --no-fund
npm run build
node dist/cli.js setup "$@"
