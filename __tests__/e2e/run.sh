#!/bin/sh
set -eu

auth_mode=${1:-both}
case "$auth_mode" in
  both|disabled|enabled) ;;
  *)
    echo 'Expected auth mode: both, disabled, or enabled.' >&2
    exit 2
    ;;
esac

generate_secret() {
  node -p "require('node:crypto').randomBytes(32).toString('hex')"
}

PEANUT_TEST_NUT_PASSWORD=$(generate_secret)
export PEANUT_TEST_NUT_PASSWORD
export NUT_HOST=localhost NUT_PORT=3493 USERNAME=admin PASSWORD="$PEANUT_TEST_NUT_PASSWORD"

test_dir=$(mktemp -d)
export AUTH_FILE_PATH="$test_dir/auth.yaml" SETTINGS_FILE="$test_dir/settings.yml"
cleanup() {
  status=$?
  docker compose down || { [ "$status" -ne 0 ] || status=1; }
  rm -rf -- "$test_dir"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

docker compose up --wait

if [ "$auth_mode" != enabled ]; then
  export WEB_USERNAME=''
  export WEB_PASSWORD=''
  pnpm exec playwright test
fi

if [ "$auth_mode" != disabled ]; then
  WEB_PASSWORD=$(generate_secret)
  export WEB_PASSWORD
  export WEB_USERNAME=admin
  pnpm exec playwright test
fi
