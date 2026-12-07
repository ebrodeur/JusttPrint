#!/bin/bash
# Fork-only (ebrodeur/JusttPrint): update the JusttPrint Compose Manager stack to the newest
# ghcr.io/ebrodeur/justtprint:deploy image, once its build has finished. Run over SSH after a
# push to `deploy`: ssh root@<server> bash -s < unraid/update-justtprint.sh
# Does nothing when the image hasn't changed.
set -euo pipefail

STACK=/boot/config/plugins/compose.manager/projects/justtprint
IMAGE=ghcr.io/ebrodeur/justtprint:deploy
CONTAINER=JusttPrint

cd "$STACK"
dc() { docker compose -p justtprint -f compose.yaml -f compose.override.yaml --env-file .env "$@"; }

running="$(docker inspect "$CONTAINER" --format '{{.Image}}' 2>/dev/null || true)"
dc pull --quiet justtprint
latest="$(docker image inspect "$IMAGE" --format '{{.Id}}')"

if [ "$running" = "$latest" ]; then
  echo "JusttPrint is up to date (${latest:7:12})."
  exit 0
fi

echo "Updating JusttPrint: ${running:7:12} -> ${latest:7:12}"
dc up -d justtprint
# Old images of this fork only; other containers' images are left alone.
docker image prune -f --filter "label=org.opencontainers.image.source=https://github.com/ebrodeur/JusttPrint" >/dev/null
echo "Done."
