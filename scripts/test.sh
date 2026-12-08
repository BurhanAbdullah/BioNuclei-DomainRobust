#!/usr/bin/env bash
# Run every check that CI runs, in one command: lint, Python, Node and browser tests.
# Browser tests run only when Playwright and Chrome are installed. Node tests only when node is on PATH.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== ruff"
ruff check .
echo "== pytest (Python, Node through tests/test_studio_js.py, browser when available)"
pytest -q "$@"
