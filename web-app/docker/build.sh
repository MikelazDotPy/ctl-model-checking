#!/usr/bin/env bash
set -euo pipefail

arch=${1:-amd64}
if [[ $# -gt 1 || ( $arch != amd64 && $arch != arm64 ) ]]; then
    printf 'Использование: %s [amd64|arm64]\n' "$0" >&2
    exit 2
fi

docker_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
project_dir=$(cd -- "$docker_dir/../.." && pwd)
archive="$docker_dir/ctl-model-checker-linux-$arch.tar.gz"

temporary_archive=$(mktemp "$docker_dir/.ctl-model-checker-XXXXXX")
trap 'rm -f -- "$temporary_archive"' EXIT
docker buildx build --pull \
    --platform "linux/$arch" \
    --file "$docker_dir/Dockerfile" \
    --tag ctl-model-checker:latest \
    --output type=docker,dest=- \
    "$project_dir" | gzip -n > "$temporary_archive"
chmod 644 "$temporary_archive"
mv -f -- "$temporary_archive" "$archive"
printf 'Готовый образ: %s\n' "$archive"
