#!/bin/bash
set -eu

psql -X -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -v "app_db=$POSTGRES_DB" <<'EOSQL'
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

ALTER DATABASE :"app_db" SET timezone TO 'UTC';
ALTER DATABASE :"app_db" SET client_encoding TO 'UTF8';
ALTER DATABASE :"app_db" SET lc_messages TO 'en_US.UTF-8';
ALTER DATABASE :"app_db" SET lc_monetary TO 'en_US.UTF-8';
ALTER DATABASE :"app_db" SET lc_numeric TO 'en_US.UTF-8';
ALTER DATABASE :"app_db" SET lc_time TO 'en_US.UTF-8';
EOSQL
