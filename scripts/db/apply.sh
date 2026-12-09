#!/usr/bin/env bash
# Applies the database security layer (RLS, roles, CHECK constraints, append-only triggers).
#
# Usage:
#   bash scripts/db/apply.sh
#
# Environment:
#   DATABASE_URL           postgres DSN (default: local app_db)
#   APP_DB_USER_PASSWORD   password for the request-time `app_user` role
#                          (local fallback: app_user_local_dev — see docs/SECURITY.md §5)
set -euo pipefail

DATABASE_URL="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:5432/app_db}"
APP_DB_USER_PASSWORD="${APP_DB_USER_PASSWORD:-app_user_local_dev}"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v app_user_password="$APP_DB_USER_PASSWORD" -f scripts/db/security.sql

echo "Security layer applied."
echo "  request-time role : app_user (password set from APP_DB_USER_PASSWORD)"
echo "  next step         : npx drizzle-kit push (if the schema changed after this script)"
