#!/usr/bin/env bash
# Commit the downloaded images in images/ to the `images` branch and push it to GitHub.
#
# master does not track images/ (see CLAUDE.md). This script commits from a throwaway
# clone of the `images` branch that holds only commits and trees, so the existing images
# are never downloaded and the main repo's .git stays small.
#
# Usage: ./publish_images.sh [--dry-run]
set -euo pipefail

dry_run=false
case "${1:-}" in
    --dry-run) dry_run=true ;;
    "") ;;
    *) echo "usage: $0 [--dry-run]" >&2; exit 2 ;;
esac

repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
remote_url=$(git -C "$repo" remote get-url origin)
# On the same drive as the images, not /tmp: new images are stored here until pushed.
tmp=$(mktemp -d "$(git -C "$repo" rev-parse --absolute-git-dir)/publish-images.XXXXXX")
trap 'rm -rf "$tmp"' EXIT

echo "Fetching the commits and trees of the images branch..."
git clone -q --bare --filter=blob:none --depth 1 --single-branch --branch images "$remote_url" "$tmp/images.git"
g() { git --git-dir="$tmp/images.git" --work-tree="$repo" "$@"; }
g config core.bare false
# Windows drives show every file as executable; without this every image looks changed.
g config core.filemode false

# Fill the index from the branch, then hash the files on disk against it. --refresh
# only compares hashes and writes no objects, so unchanged images are skipped below.
echo "Comparing images/ with the branch (this reads every image once)..."
g read-tree HEAD
g update-index -q --refresh > /dev/null || true

# -f because master's .gitignore ignores images/. BWIKI images are never committed.
g add -A -f -- images ':(exclude)images/bwiki' ':(exclude)*.part'

# --no-renames: rename detection would download the old images to compare them.
changes=$(g diff --cached --name-status --no-renames)
if [[ -z "$changes" ]]; then
    echo "The images branch is already up to date."
    exit 0
fi

added=$(grep -c '^A' <<< "$changes" || true)
modified=$(grep -c '^M' <<< "$changes" || true)
deleted=$(grep -c '^D' <<< "$changes" || true)
echo "$added added, $modified modified, $deleted deleted:"
head -n 20 <<< "$changes"
(( $(wc -l <<< "$changes") > 20 )) && echo "..."

if $dry_run; then
    echo "Dry run: nothing committed or pushed."
    exit 0
fi

# -q skips the commit summary, which would also download the old images.
g commit -q -m "Add downloaded images ($(date +%F))" \
    -m "$added added, $modified modified, $deleted deleted."
# --no-thin: a thin pack would download old images to use as delta bases.
g push -q --no-thin origin HEAD:refs/heads/images
echo "Pushed $(g rev-parse --short HEAD) to the images branch."
