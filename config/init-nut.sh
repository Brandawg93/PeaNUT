#!/bin/sh
set -eu

cp /fixtures/.setup /fixtures/nut.conf /fixtures/ups.conf /fixtures/upsd.conf /fixtures/dummy* /etc/nut/

if [ -z "${API_PASSWORD:-}" ]; then
  API_PASSWORD=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
fi
export API_PASSWORD

printf '[admin]\n  password = %s\n  actions = set\n  actions = fsd\n  instcmds = all\n  upsmon primary\n' "$API_PASSWORD" > /etc/nut/upsd.users
printf 'MONITOR ups@localhost 1 admin %s primary\nRUN_AS_USER nut\n' "$API_PASSWORD" > /etc/nut/upsmon.conf
exec /usr/local/bin/entrypoint.sh
