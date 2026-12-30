#!/usr/bin/env bash
# Run the plugin's tests in a clean, headless Neovim.
set -euo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
exec nvim --clean --headless -l "$root/tests/mdenc_spec.lua"
