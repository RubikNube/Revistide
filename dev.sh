#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
cargo run -p revistide-server &
backend_pid=$!
cleanup() { kill "$backend_pid" 2>/dev/null || true; }
trap cleanup EXIT INT TERM
npm run dev --prefix frontend
