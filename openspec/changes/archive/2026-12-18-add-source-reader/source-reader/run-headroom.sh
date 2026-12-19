#!/bin/bash
# Run the scaled headroom benchmark for every kind on each pinned repository, two slots at once in the production image.
# usage: run-headroom.sh <image> <repositories-dir> <output-dir> <runs> [<idle-worker-mb>] [<size-mb>], from the repo
# root. with a size, each kind measures that size alone in a container of its own. each run set takes a folder of its
# own and overwrites nothing. the scripts mount inside a workspace that depends on the pipeline, because the image holds
# no scripts
set -u
image="$1"
repositories_dir="$(cd "$2" && pwd)"
output_dir="$3"
runs="$4"
idle_worker_mb="${5:-}"
size_mb="${6:-}"
log_file="$output_dir/run-log.txt"
if [ -e "$log_file" ]; then
	echo "run-headroom.sh: $output_dir already holds a run. name another folder" >&2
	exit 1
fi
mkdir -p "$output_dir"
echo "image $(docker image inspect --format '{{.Id}}' "$image") runs=$runs idle-worker-mb=${idle_worker_mb:-0} size-mb=${size_mb:-series}" > "$log_file"
for repository in carlnotes temporal-sdk-typescript vscode; do
	for kind in performance quality security upgrades; do
		started_at=$(date +%s)
		docker run --rm --cpus 4 --memory 8g \
			-v "$PWD/scripts:/app/apps/worker/benchmark:ro" -v "$repositories_dir:/trees:ro" \
			"$image" bun apps/worker/benchmark/benchmark-inspection-reader.ts \
			--path "/trees/$repository" --kind "$kind" --runs "$runs" --scaled --slots 2 --static-checks --snapshot-child \
			${idle_worker_mb:+--idle-worker-mb "$idle_worker_mb"} ${size_mb:+--size-mb "$size_mb"} --json \
			> "$output_dir/$repository.$kind.headroom.json" 2>> "$log_file"
		echo "$repository $kind exit=$? seconds=$(( $(date +%s) - started_at ))" >> "$log_file"
	done
done
echo "done" >> "$log_file"
