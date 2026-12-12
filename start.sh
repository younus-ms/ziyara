#!/usr/bin/env sh
# Ziyara - start script for Linux/macOS
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install Node.js 22 LTS from https://nodejs.org"
  exit 1
fi
echo "Starting Ziyara on http://localhost:${PORT:-8080}"
node server.js
