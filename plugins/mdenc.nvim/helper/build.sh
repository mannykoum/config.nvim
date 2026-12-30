#!/usr/bin/env bash
# Rebuild mdenc.mjs from Meld Encrypt's own source at the release pinned in
# ./UPSTREAM. Needed only when moving to a new plugin release: the built file is
# committed, so using the helper needs Node.js and nothing else.
#
#   helper/build.sh && node --test helper/test/helper.test.mjs
set -euo pipefail

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
tag=$(sed -n 's/^tag=//p' "$here/UPSTREAM")
commit=$(sed -n 's/^commit=//p' "$here/UPSTREAM")
esbuild_version=$(sed -n 's/^esbuild=//p' "$here/UPSTREAM")

cache="${XDG_CACHE_HOME:-$HOME/.cache}/mdenc-build"
upstream="$cache/obsidian-encrypt-$tag"
tools="$cache/tools"

if [ ! -d "$upstream/.git" ]; then
    mkdir -p "$cache"
    git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$tag" \
        https://github.com/meld-cp/obsidian-encrypt.git "$upstream"
fi
actual=$(git -C "$upstream" rev-parse HEAD)
if [ "$actual" != "$commit" ]; then
    echo "Upstream checkout is at $actual, UPSTREAM pins $commit." >&2
    exit 1
fi
if [ -n "$(git -C "$upstream" status --porcelain)" ]; then
    echo "Upstream checkout $upstream has local changes; delete it and run again." >&2
    exit 1
fi

if [ "$("$tools/node_modules/.bin/esbuild" --version 2>/dev/null)" != "$esbuild_version" ]; then
    mkdir -p "$tools"
    npm install --prefix "$tools" --ignore-scripts --no-save --no-audit --no-fund \
        "esbuild@$esbuild_version"
fi

# Run from here so the bundle is the same whatever directory this is called from.
cd "$here"
"$tools/node_modules/.bin/esbuild" "$here/src/main.ts" \
    --bundle --platform=node --format=esm --target=node20 \
    --alias:@meld="$upstream/src" \
    --tsconfig-raw='{}' \
    --define:__UPSTREAM_TAG__="\"$tag\"" \
    --banner:js='#!/usr/bin/env node' \
    --outfile="$here/mdenc.mjs" \
    --log-level=warning
chmod +x "$here/mdenc.mjs"
echo "Built $here/mdenc.mjs from obsidian-encrypt $tag."
