#!/usr/bin/env bash
# Builds and runs compose.yaml with a disposable database: migrate, visit, crash each part, back up and restore.
# Everything it creates belongs to the Compose project "icon-check". Three small files stay in the temporary folder.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
key() { od -An -N16 -tx1 /dev/urandom | tr -d ' \n'; }
uuid() { cat /proc/sys/kernel/random/uuid; }
owner=$(key) app=$(key) super=$(key)
cat > "$work/env" <<E
PILOT_HOST=localhost
DATABASE_URL=postgres://icon_app:$app@db:5432/icon
MIGRATION_DATABASE_URL=postgres://icon_owner:$owner@db:5432/icon
RESTORE_DATABASE_URL=postgres://icon_owner:$owner@db:5432/icon_copy
APP_DB_ROLE=icon_app
BETTER_AUTH_SECRET=$(key)$(key)
E
cat > "$work/db.yaml" <<E
services:
  db:
    image: postgres:18-bookworm
    networks: [inner]
    environment: { POSTGRES_PASSWORD: $super }
  tools:
    volumes: !override ["archive:/backup"]
volumes:
  archive:
E
files=(-f compose.yaml -f "$work/db.yaml")
# Optional: images that were built elsewhere.
if [ -n "${IMAGES:-}" ]; then files+=(-f "$IMAGES"); fi
dc() { docker compose -p icon-check --env-file "$work/env" --project-directory . "${files[@]}" "$@"; }
finish() {
  code=$?
  [ $code = 0 ] || dc logs --tail 40 || true
  dc --profile tools down -v >/dev/null 2>&1 || true
  exit $code
}
trap finish EXIT
[ -n "${IMAGES:-}" ] || dc --profile tools build --quiet
dc up -d db
for _ in $(seq 30); do
  dc exec -T db pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break
  sleep 1
done
dc exec -T db psql -v ON_ERROR_STOP=1 -U postgres -q \
  -c "create role icon_owner login password '$owner'" -c "create role icon_app login password '$app'" \
  -c 'create database icon owner icon_owner' -c 'create database icon_copy owner icon_owner'
dc run --rm -T tools node src/migrate.ts
mall=$(echo '{"kind":"mall","name":"Check"}' | dc run --rm -T tools node src/provision.ts | tail -1 | tr -d '\r')
dc run --rm -T tools node src/importIcon.ts "$mall" --examples >/dev/null
# A new mall opens when the platform records its contract.
dc exec -T db psql -v ON_ERROR_STOP=1 -U postgres -q -d icon -c "update mall set saas_end=now()+interval '1 month'"
dc up -d web api
web() { curl -sk --noproxy localhost -m 8 -b "$work/jar" -c "$work/jar" "$@"; }
code() { web -o /dev/null -w '%{http_code}' "$1" || true; }
visit="https://localhost/v1/visitor/$mall"
until_ok() {
  for _ in $(seq 30); do
    if [ "$(code "$1")" = 200 ]; then echo "ok $2"; return; fi
    sleep 1
  done
  echo "failed $2: $(code "$1")"
  return 1
}
until_ok https://localhost/health/ready 'server is ready'
post=(-H 'origin: https://localhost' -H 'content-type: application/json')
entry=$(web "$visit/session" "${post[@]}" -H "idempotency-key: $(uuid)" -d '{"zone":"floor-0-gate-a"}')
case $entry in
  *'"role":"visitor"'*) ;;
  *) echo "failed visit: $entry"; exit 1 ;;
esac
until_ok "$visit/directory?limit=1" 'visit over HTTPS'
# A crash inside the container, unlike docker kill, lets the restart policy work.
as_root=()
[ "$(id -u)" = 0 ] || as_root=(sudo)
for part in web api; do
  "${as_root[@]}" kill -9 "$(docker inspect -f '{{.State.Pid}}' "$(dc ps -q $part)")"
  sleep 1
  until_ok "$visit/directory?limit=1" "$part came back by itself"
done
dc restart db >/dev/null 2>&1
until_ok "$visit/directory?limit=1" 'the server found the database again'
answers=''
for i in $(seq 14); do
  answers+=$(web -o /dev/null -w '%{http_code} ' https://localhost/v1/commands/auth/password "${post[@]}" \
    -H "x-forwarded-for: 9.9.9.$i" -H "idempotency-key: $(uuid)" -d '{"phone":"0599999999","password":"not-the-password"}')
done
case $answers in
  *429*) echo 'ok a forged address does not lift the sign-in limit' ;;
  *) echo "failed limit: $answers"; exit 1 ;;
esac
dc run --rm -T tools node src/backup.ts backup /backup/icon.dump
dc run --rm -T tools node src/backup.ts restore /backup/icon.dump
dc run --rm -T tools node src/cleanup.ts >/dev/null
echo 'ok containers'
