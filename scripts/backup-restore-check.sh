#!/usr/bin/env bash
# Backup and restore check (Phase 6): dump a database, restore the dump into an EMPTY database, and prove
# the copy is complete and consistent.
#
#   scripts/backup-restore-check.sh <source-db-url> <empty-target-db-url> [backup-dir]
#
# - Dumps, with pg_dump (custom format), into backup-dir (default backup-YYYYmmdd-HHMM/), which is the
#   backup itself:
#     public.dump  the app's schema and data (everything the migrations create)
#     users.dump   the rows of auth.users / auth.identities (sign-ins) and storage.buckets / storage.objects
#                  (photo records). Supabase owns those schemas, so only their rows are taken.
#   Expense photo FILES live in Supabase Storage, not in Postgres: copy the expense-photos bucket separately.
# - Restores into the target: users.dump first (rows only), then public.dump. The target must be a fresh
#   Supabase database (auth and storage present, public empty); the script refuses a target that already
#   has tables in "public", so it can never overwrite live data.
# - Compares the row count of every table in "public" between source and target, and a checksum of the
#   money and stock columns (products, sales, customer and supplier balances).
# - Runs the stock ledger check (BUG-07) on the restored copy.
#
# For Supabase: the source URL is the project's direct connection string (Project Settings -> Database).
# Restore into a fresh project or a local `supabase start` database. Never point the target at production.
set -euo pipefail

SRC=${1:?source database URL}
DST=${2:?empty target database URL}
DIR=${3:-backup-$(date +%Y%m%d-%H%M)}

q() { psql "$1" -X -A -t -v ON_ERROR_STOP=1 -c "$2"; }

if [ "$(q "$DST" "select count(*) from information_schema.tables where table_schema = 'public'")" != "0" ]; then
  echo "The target already has tables in public. Restore only into an empty database." >&2
  exit 2
fi

echo "1/4 Dumping the source to $DIR/"
mkdir -p "$DIR"
pg_dump "$SRC" --format=custom --no-owner --schema=public --file="$DIR/public.dump"
USER_TABLES=$(q "$SRC" "select string_agg('--table=' || n || '.' || c, ' ') from (values ('auth','users'),('auth','identities'),('storage','buckets'),('storage','objects')) v(n,c) where to_regclass(n || '.' || c) is not null")
# shellcheck disable=SC2086
pg_dump "$SRC" --format=custom --no-owner --data-only $USER_TABLES --file="$DIR/users.dump"

echo "2/4 Restoring into the target"
pg_restore --dbname="$DST" --no-owner --data-only --exit-on-error "$DIR/users.dump"
# The target already has its own (empty) public schema, with Supabase's grants on it: keep it.
pg_restore --list "$DIR/public.dump" | grep -Ev ' (SCHEMA|COMMENT) - public ' >"$DIR/public.list"
pg_restore --dbname="$DST" --no-owner --exit-on-error --use-list="$DIR/public.list" "$DIR/public.dump"

echo "3/4 Comparing row counts and money/stock checksums"
COUNTS="select string_agg(t || '=' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', t), false, true, '')))[1]::text, ' ' order by t)
          from (select table_name::text as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE') x"
SUMS="select concat_ws(' ',
        (select coalesce(sum(stock), 0) || '/' || coalesce(sum(avg_cost_minor), 0) from products),
        (select coalesce(sum(total_minor), 0) || '/' || count(*) filter (where status = 'voided') from sales),
        (select coalesce(sum(balance_minor), 0) from customers),
        (select coalesce(sum(balance_minor), 0) from suppliers),
        (select coalesce(sum(amount_minor), 0) from cash_movements))"
a=$(q "$SRC" "$COUNTS"); b=$(q "$DST" "$COUNTS")
if [ "$a" != "$b" ]; then echo "Row counts differ:"; diff <(tr ' ' '\n' <<<"$a") <(tr ' ' '\n' <<<"$b") || true; exit 1; fi
a=$(q "$SRC" "$SUMS"); b=$(q "$DST" "$SUMS")
if [ "$a" != "$b" ]; then echo "Checksums differ: source $a, restored $b"; exit 1; fi
echo "   $(wc -w <<<"$(q "$DST" "$COUNTS")" | tr -d ' ') tables match; checksums $b"

echo "4/4 Stock ledger check on the restored copy"
m=$(q "$DST" "select count(*) from stock_ledger_mismatches(null)")
if [ "$m" != "0" ]; then echo "$m product(s) do not reconcile in the restored copy"; exit 1; fi
echo "Backup and restore check passed. Backup: $DIR/"
