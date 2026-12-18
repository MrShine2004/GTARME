# Invoked by deploy-vps.cjs. Standard input carries only the compressed release.
set -Eeuo pipefail
umask 077
action=$1
bind=$2
port=$3
digest=$4
app=gta7mp
label=org.gta7mp.deployment
image=node:24-bookworm-slim
base="$HOME/.gta7mp"
mkdir -p "$base"
cd "$base"
exec 9>deploy.lock
flock -n 9 || { echo "Another deployment is running." >&2; exit 1; }
docker info >/dev/null || { echo "Docker access is required for this SSH user." >&2; exit 1; }
exists() { docker container inspect "$1" >/dev/null 2>&1; }
owned() {
  test "$(docker inspect -f '{{index .Config.Labels "org.gta7mp.deployment"}}' "$1")" = "$base"
}
for name in "$app" "$app-previous"; do
  if exists "$name" && ! owned "$name"; then
    echo "Container name already in use: $name. Nothing changed." >&2
    exit 1
  fi
done
case "$action" in
  status)
    docker ps -a --filter "label=$label=$base"
    if exists "$app"; then docker logs --tail 12 "$app"; fi
    exit 0 ;;
  stop)
    if exists "$app"; then docker stop -t 45 "$app"; fi
    exit 0 ;;
  deploy) ;;
  *) exit 2 ;;
esac
[[ "$digest" =~ ^[0-9a-f]{64}$ ]] || exit 2
if ! docker image inspect "$image" >/dev/null 2>&1; then docker pull "$image"; fi
if ! exists "$app" && exists "$app-previous"; then
  docker rename "$app-previous" "$app"
fi
previous=
if exists "$app"; then
  previous=$(docker inspect -f '{{index .Config.Labels "org.gta7mp.release"}}' "$app")
fi
release=$(mktemp -d "$base/release.XXXXXXXX")
moved=0
attempted=0
running=false
cleanup() {
  local status=$?
  trap - EXIT INT TERM HUP
  set +e
  if (( status != 0 )); then
    echo "Deployment failed." >&2
    if (( attempted )) && exists "$app" && owned "$app"; then
      docker logs --tail 20 "$app" >&2
      docker rm -f "$app" >/dev/null
    fi
    if (( moved )); then
      docker rename "$app-previous" "$app"
      if [[ "$running" == true ]]; then docker start "$app"; fi
    fi
    if [[ "$release" == "$base"/release.???????? ]]; then rm -rf -- "$release"; fi
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
mkdir "$release/app"
if [[ "$previous" == "$base"/release.???????? && -d "$previous/data" && -f "$previous/digest" && "$(cat "$previous/digest")" == "$digest" ]]; then
  cp -al "$previous/data" "$release/data"
  echo 'GTA7_UPLOAD code'
else
  echo 'GTA7_UPLOAD full'
fi
tar -xzf - --no-same-owner -C "$release/app"
cd "$release/app"
test -s serve-lan.cjs
test -s dist/index.html
if [[ ! -d "$release/data" ]]; then
  mkdir "$release/data"
  find dist -type f \( -name '*.json' -o -name '*.webp' -o -size +1048576c \) -exec ln -t "$release/data" {} +
else
  cp -al "$release/data/." dist/
fi
test -s dist/district-data.js
echo "$digest" > "$release/digest"
chmod -R u=rwX,go=rX "$release/app"
cd "$base"
mkdir -p saves
touch server.env
chmod 600 server.env
# Only this game's dedicated save directory is writable by the node user.
docker run --rm --network none -v "$base/saves:/saves" "$image" chown node:node /saves
if exists "$app-previous"; then docker rm "$app-previous" >/dev/null; fi
if exists "$app"; then
  running=$(docker inspect -f '{{.State.Running}}' "$app")
  docker rename "$app" "$app-previous"
  moved=1
  docker stop -t 45 "$app-previous" >/dev/null
fi
attempted=1
docker run -d --name "$app" --label "$label=$base" --label "org.gta7mp.release=$release" \
  --restart unless-stopped --stop-timeout 45 --user node --read-only --cap-drop ALL \
  --security-opt no-new-privileges --memory 1536m --log-opt max-size=5m --log-opt max-file=2 \
  -p "$bind:$port:8080/tcp" -v "$release/app:/game:ro" -v "$base/saves:/saves" \
  --env-file "$base/server.env" -e HOST=0.0.0.0 -e PORT=8080 -e SURVIVAL_SAVE_FILE=/saves/world.json \
  -w /game "$image" node serve-lan.cjs
echo "Waiting for multiplayer..."
for i in {1..90}; do
  if [[ "$(docker inspect -f '{{.RestartCount}}' "$app")" =~ ^([3-9]|[1-9][0-9]+)$ ]]; then
    echo "Game failed to start repeatedly." >&2
    exit 1
  fi
  if docker exec "$app" node -e 'fetch("http://127.0.0.1:8080/multiplayer",{signal:AbortSignal.timeout(2000)}).then(async r=>{if(!r.ok)process.exit(1);await r.json()}).catch(()=>process.exit(1))' >/dev/null 2>&1; then
    trap - EXIT INT TERM HUP
    echo "Multiplayer ready."
    for dir in "$base"/release.????????; do
      if [[ -d "$dir" && "$dir" != "$release" && "$dir" != "$previous" && -f "$dir/digest" ]]; then
        rm -rf -- "$dir"
      fi
    done
    exit 0
  fi
  sleep 2
done
exit 1
