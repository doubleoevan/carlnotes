#!/usr/bin/env bash
set -euo pipefail

# allow workspace manifests and the inspection eval's fixture repositories
allowed='^(package\.json|apps/[^/]+/package\.json|packages/[^/]+/package\.json|evals/inspection-findings/repositories/[^/]+/tree/(.+/)?package\.json)$'

# check the supplied paths or audit all tracked and untracked manifests when run directly
if (( $# )); then
  printf '%s\0' "$@"
else
  git ls-files --cached --others --exclude-standard -z -- '*package.json'
fi | (
  # name each misplaced manifest without splitting filenames on whitespace
  status=0
  while IFS= read -r -d '' file; do
    if [[ "$file" == *package.json && ! "$file" =~ $allowed ]]; then
      echo "structure: $file is outside a workspace. workspaces: a package.json lives at the root, in apps/<name>, or in packages/<name>" >&2
      status=2
    fi
  done
  exit "$status"
) || exit 2
