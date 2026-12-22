#!/bin/sh
set -eu

node scripts/preflight.mjs
node scripts/migrate.mjs
exec node server.js
