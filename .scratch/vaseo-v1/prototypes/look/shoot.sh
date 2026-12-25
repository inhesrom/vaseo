#!/bin/sh
# PROTOTYPE: re-create the PNGs in shots/
cd "$(dirname "$0")" && mkdir -p shots
B=$(ls -d "$HOME"/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell | tail -1)
shot(){ "$B" --hide-scrollbars --allow-file-access-from-files --force-device-scale-factor=2 --window-size="$2" --screenshot="$PWD/shots/$1.png" "file://$PWD/index.html?$3" >/dev/null 2>&1; }
for v in A B C; do i=1; for s in agent split keys jump pr terminal worktree; do shot "$v-$i-$s" 1360,852 "variant=$v&screen=$i"; i=$((i+1)); done; shot "$v-8-phone" 500,900 "variant=$v&screen=8"; done
for t in gruvbox-dark tokyo-night rose-pine catppuccin-latte; do shot "theme-$t" 1360,852 "variant=A&screen=2&theme=$t"; done
ls shots | wc -l
