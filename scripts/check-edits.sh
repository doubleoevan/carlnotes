#!/usr/bin/env bash
set -euo pipefail

# ignore hook payloads and resolve both checks from the worktree root
exec </dev/null
root=$(git rev-parse --show-toplevel) || exit 2
cd "$root" || exit 2

# use the PR base or the tip before the push in CI
base=${EDIT_CHECKS_BASE:-}
if [[ -z "$base" ]]; then
  # compare local work with the branch point so unrelated changes on main stay out
  main=refs/remotes/origin/main
  if ! git rev-parse --verify --quiet "$main" >/dev/null; then
    main=refs/heads/main
  fi
  base=$(git merge-base HEAD "$main") || {
    echo "edit checks: no common history with $main" >&2
    exit 2
  }
elif [[ "$base" =~ ^0+$ ]]; then
  # compare a newly created ref with the empty tree
  base=$(git hash-object -t tree --stdin) || exit 2
fi

# compare the working tree with the base and include untracked files Git has not ignored
{
  git diff --no-renames --name-only --diff-filter=d -z "$base" -- &&
    git ls-files --others --exclude-standard -z
} | (
  # collect all violations and preserve spaces and newlines in filenames
  status=0
  while IFS= read -r -d '' file; do
    case "$file" in
      *.ts) bash scripts/check-comment-groups.sh "$file" || status=2 ;;
      *package.json) bash scripts/check-structure.sh "$file" || status=2 ;;
    esac
  done
  exit "$status"
) || exit 2
