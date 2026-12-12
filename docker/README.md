# Angry Birdman - Docker Infrastructure

This directory contains Docker-related configuration and documentation for the
Angry Birdman project.

## Overview

Angry Birdman uses Docker and Docker Compose to provide a consistent,
containerized development environment with all required services:

- **PostgreSQL 18** - Primary database for application data and Keycloak
- **Valkey 7.2** - Redis-compatible cache for session state and caching
- **Keycloak 23** - Identity provider for authentication and user management

## Quick Start

### Prerequisites

- Docker 24.0+ installed
- Docker Compose V2 (comes with Docker Desktop)
- 8GB RAM minimum (16GB recommended)
- 10GB free disk space

### Starting the Infrastructure

1. **Copy environment template:**
   ```bash
   cp .env.example .env
   ```
2. **Review and customize .env file:** Edit `.env` with your preferred
   configuration (optional for development)

3. **Start all services:**
   ```bash
   npm run docker:up
   ```
4. **View logs:**

   ```bash
   docker-compose logs -f
   ```

5. **Check service health:**
   ```bash
   docker-compose ps
   ```

### First-Time Setup

After starting the infrastructure for the first time:

1. **Verify PostgreSQL:**

   ```bash
   docker exec -it angrybirdman-postgres psql -U angrybirdman -c "\l"
   ```

   You should see `angrybirdman` and `keycloak` databases.

2. **Verify Valkey:**

   ```bash
   docker exec -it angrybirdman-valkey valkey-cli ping
   ```

   Should return `PONG`.

3. **Access Keycloak Admin Console:**
   - URL: http://localhost:8080
   - Username: `admin` (or value from .env)
   - Password: `admin` (or value from .env)

4. **Import Keycloak Realm (if not auto-imported):** See
   `keycloak/config/README.md` for instructions.

### Deployed Environment Initialization

For test/production deployments, the initialization of essential users and
system data is handled automatically by the deployment pipeline. You do not need
to run any manual initialization scripts.

**What gets initialized automatically:**

1. **Keycloak "superadmin" user** (angrybirdman realm)
   - Username: `superadmin`
   - Password: Same as `KEYCLOAK_ADMIN_PASSWORD` from `.env.test`
   - Email: `superadmin@angrybirdman.app`

2. **Essential database records:**
   - Action codes (HOLD, WARN, KICK, RESERVE, PASS)
   - System settings (nextBattleStartDate, schedulerEnabled)
   - Superadmin user profile (linked to Keycloak account)

**How it works:**

The deployment pipeline automatically runs `docker/finish-init.sh` after
applying database migrations. This script is idempotent and checks whether
initialization is already complete before proceeding. If the superadmin user
already exists in Keycloak, the script skips initialization.

**Note for local development:**

Local development uses different scripts that create additional test data:

- `scripts/create-keycloak-test-users.sh` - Creates test users in Keycloak
- `database/prisma/seed.ts` (via `npm run seed`) - Seeds database with sample
  data

The deployed environment initialization only creates the minimal essential data
needed for production operation.

## Service Details

### PostgreSQL

- **Container Name:** `angrybirdman-postgres`
- **Port:** 5432 (configurable via POSTGRES_PORT)
- **Databases:** `angrybirdman` (app), `keycloak` (IdP)
- **Volume:** `angrybirdman-postgres-data-pg18`
- **Initialization:** Scripts in `database/postgres/init/`

**Connection String (from host):**

```
postgresql://angrybirdman:angrybirdman_dev_password@localhost:5432/angrybirdman
```

**Connection String (from other containers):**

```
postgresql://angrybirdman:angrybirdman_dev_password@postgres:5432/angrybirdman
```

### Valkey

- **Container Name:** `angrybirdman-valkey`
- **Port:** 6379 (configurable via VALKEY_PORT)
- **Volume:** `angrybirdman-valkey-data`
- **Persistence:** AOF (Append-Only File) enabled
- **Max Memory:** 256MB (configurable via VALKEY_MAXMEMORY)
- **Eviction Policy:** allkeys-lru

**Connection String (from host):**

```
redis://localhost:6379
```

**Connection String (from other containers):**

```
redis://valkey:6379
```

### Keycloak

- **Container Name:** `angrybirdman-keycloak`
- **Port:** 8080 (configurable via KEYCLOAK_PORT)
- **Volume:** `angrybirdman-keycloak-data`
- **Mode:** Development (start-dev)
- **Realm:** `angrybirdman` (imported from config)

**Admin Console:** http://localhost:8080

**Realm Endpoints:**

- Account Console: http://localhost:8080/realms/angrybirdman/account
- OpenID Config:
  http://localhost:8080/realms/angrybirdman/.well-known/openid-configuration

## Docker Compose Files

### docker-compose.yml (Base Configuration)

The main Docker Compose file defining all services with production-ready
defaults. This file should work across all environments with environment
variable customization.

**Services:**

- `postgres` - PostgreSQL database
- `valkey` - Valkey cache
- `keycloak` - Identity provider

**Networks:**

- `angrybirdman-network` - Bridge network connecting all services

**Volumes:**

- `angrybirdman-postgres-data-pg18` - PostgreSQL data persistence
- `angrybirdman-valkey-data` - Valkey data persistence
- `angrybirdman-keycloak-data` - Keycloak data persistence

### docker-compose.override.yml (Local Development)

Override file automatically merged with `docker-compose.yml` for local
development. Contains development-specific customizations like verbose logging
and optional development tools.

**Customizations:**

- Verbose logging enabled
- Debug modes for troubleshooting
- Optional pgAdmin and Redis Commander (commented out)

## Management Commands

### Starting Services

```bash
# Start all services
npm run docker:up

# Start specific service
bash scripts/validate-postgres-triplet.sh local && docker compose up -d postgres

# Start with logs in foreground
bash scripts/validate-postgres-triplet.sh local && docker compose up
```

### Stopping Services

```bash
# Stop all services
docker-compose stop

# Stop specific service
docker-compose stop postgres

# Stop and remove containers
docker-compose down

# Stop and remove containers AND volumes (data loss!)
docker-compose down -v
```

### Viewing Logs

```bash
# View logs for all services
docker-compose logs

# Follow logs in real-time
docker-compose logs -f

# View logs for specific service
docker-compose logs postgres

# View last 100 lines
docker-compose logs --tail=100
```

### Service Health

```bash
# Check service status
docker-compose ps

# Check resource usage
docker stats

# Inspect a service
docker-compose exec postgres env
```

### Database Operations

```bash
# Connect to PostgreSQL
docker exec -it angrybirdman-postgres psql -U angrybirdman

# Run SQL file
docker exec -i angrybirdman-postgres psql -U angrybirdman < backup.sql

# Create database backup
docker exec angrybirdman-postgres pg_dump -U angrybirdman angrybirdman > backup.sql

# Restore database backup
docker exec -i angrybirdman-postgres psql -U angrybirdman angrybirdman < backup.sql
```

### Cache Operations

```bash
# Connect to Valkey CLI
docker exec -it angrybirdman-valkey valkey-cli

# Clear all cache
docker exec angrybirdman-valkey valkey-cli FLUSHALL

# View cache info
docker exec angrybirdman-valkey valkey-cli INFO
```

### Keycloak Operations

```bash
# View Keycloak logs
docker-compose logs keycloak

# Restart Keycloak
docker-compose restart keycloak

# Access Keycloak CLI
docker exec -it angrybirdman-keycloak /opt/keycloak/bin/kc.sh
```

## Development Workflow

### Fresh Start (Reset Everything)

```bash
# Stop and remove containers and volumes
docker-compose down -v

# Remove any orphaned volumes
docker volume prune

# Start fresh
npm run docker:up

# Check initialization logs
docker-compose logs postgres keycloak
```

### Update Configuration

After changing configuration files:

```bash
# Rebuild and restart services
bash scripts/validate-postgres-triplet.sh local && docker compose up -d --build

# Or recreate specific service
bash scripts/validate-postgres-triplet.sh local && docker compose up -d --force-recreate postgres
```

### Add Development Tools

Uncomment pgAdmin and Redis Commander in `docker-compose.override.yml`:

```yaml
# Uncomment these services in docker-compose.override.yml
pgadmin: # http://localhost:5050
redis-commander: # http://localhost:8081
```

Then restart:

```bash
npm run docker:up
```

## Networking

All services are connected via the `angrybirdman-network` bridge network:

```
angrybirdman-network (172.x.x.x/16)
├── postgres (service name: postgres, container: angrybirdman-postgres)
├── valkey (service name: valkey, container: angrybirdman-valkey)
└── keycloak (service name: keycloak, container: angrybirdman-keycloak)
```

**Inter-service communication:**

- Services use service names as hostnames (e.g., `postgres:5432`)
- No need for IP addresses, Docker DNS handles resolution
- All services can communicate on internal network

**External access:**

- Ports are exposed to host via port mappings
- Accessible via `localhost:<port>` from host machine

## Data Persistence

### Volumes

Data is persisted in named Docker volumes:

```bash
# List volumes
docker volume ls | grep angrybirdman

# Inspect the default local PostgreSQL 18 volume
docker volume inspect angrybirdman-postgres-data-pg18
```

### PostgreSQL Version and Recovery

Fresh installations use the pinned `postgres:18.7-alpine3.25` image, mount
`/var/lib/postgresql`, and select the `-pg18` volume for the environment:

| Environment | PostgreSQL 18 volume                   | Retained PostgreSQL 15 volume     |
| ----------- | -------------------------------------- | --------------------------------- |
| Local       | `angrybirdman-postgres-data-pg18`      | `angrybirdman-postgres-data`      |
| Test        | `angrybirdman-test-postgres-data-pg18` | `angrybirdman-test-postgres-data` |
| Production  | `angrybirdman-prod-postgres-data-pg18` | `angrybirdman-prod-postgres-data` |

Use the full image digest shown in the corresponding `.env.example` when setting
`POSTGRES_IMAGE`, `POSTGRES_VOLUME_NAME`, and `POSTGRES_DATA_MOUNT`. Set all
three or none. Guarded startup and deployment reject partial or mismatched
triplets. When no triplet is set and the old volume exists, the guard stops:
explicitly select the verified PostgreSQL 18 triplet, or use the complete
PostgreSQL 15 triplet while preparing a migration. Direct Compose startup
bypasses this protection.

For an explicitly selected PostgreSQL 15 triplet, use
`POSTGRES_IMAGE=postgres:15-alpine`, the matching retained 15 volume from the
table, and `POSTGRES_DATA_MOUNT=/var/lib/postgresql/data`. For PostgreSQL 18,
use the pinned image and mount in the example, with the matching 18 volume.
Changing to the 15 triplet is not a safe rollback after 18 has accepted writes.

Do not treat changing the image or volume as a data upgrade. Existing 15 data
requires the dump/restore process in the
[upgrade plan](../plans/postgresql-18-upgrade.md). The retained 15 volumes
predate subsequent 18 writes. Switching back after writes loses those changes;
an owner-approved recovery decision or separately designed reverse migration is
required. Never restore an 18 data directory into PostgreSQL 15.

For backup and restore, use database dumps and the environment-specific
procedures; test restores in an isolated instance. Do not copy a live PostgreSQL
data volume as a backup or overwrite a live volume.

### Backup Strategy

For development:

1. **Regular database dumps** (see Database Operations above)
2. **Version control** for initialization scripts and configuration
3. **Volume backups** before major changes

For production:

1. **Automated database backups** with retention policy
2. **Point-in-time recovery** enabled on PostgreSQL
3. **Volume snapshots** on cloud provider
4. **Off-site backup storage**

## Environment Variables

All services use environment variables for configuration. See `.env.example` for
complete list.

**Critical Variables:**

- `POSTGRES_PASSWORD` - Database password
- `KEYCLOAK_ADMIN_PASSWORD` - Keycloak admin password
- `VALKEY_MAXMEMORY` - Cache memory limit

**Override in .env file** (not committed to git)

## Troubleshooting

### Services Won't Start

```bash
# Check Docker daemon is running
docker info

# Check Docker Compose version
docker-compose version

# View error logs
docker-compose logs
```

### Port Conflicts

If ports are already in use, change them in `.env`:

```
POSTGRES_PORT=5433
KEYCLOAK_PORT=8081
VALKEY_PORT=6380
```

### Database Connection Errors

```bash
# Verify database is running
docker-compose ps postgres

# Check health status
docker inspect angrybirdman-postgres | grep -A5 Health

# Test connection
docker exec angrybirdman-postgres pg_isready -U angrybirdman
```

### Keycloak Won't Start

```bash
# Check Keycloak logs
docker-compose logs keycloak

# Common issues:
# - Waiting for PostgreSQL (check postgres health)
# - Port conflict (change KEYCLOAK_PORT)
# - Memory issues (increase Docker memory allocation)
```

### Volume Permission Issues

Inspect the container logs and volume ownership first. Do not remove the data
volume to fix permissions: removing it destroys the stored database. Preserve
backups and follow the recovery procedure before making changes.

### Network Issues

```bash
# Recreate network
docker-compose down
docker network rm angrybirdman-network
npm run docker:up

# Check network connectivity
docker exec angrybirdman-keycloak ping postgres
```

## Security Considerations

### Development Environment

Current configuration is optimized for development:

- Weak passwords
- HTTP (not HTTPS)
- Debug logging enabled
- Exposed ports on all interfaces

**This is NOT suitable for production deployment.**

### Production Deployment

For production, you must:

1. **Use strong, random passwords**
2. **Enable HTTPS/TLS** on all services
3. **Restrict port exposure** (use reverse proxy)
4. **Enable production mode** on Keycloak (remove `start-dev`)
5. **Configure firewalls** and network segmentation
6. **Enable authentication** on Valkey
7. **Implement monitoring** and alerting
8. **Set up automated backups**
9. **Use secrets management** (not .env files)
10. **Regular security updates** and patch management

For GitHub Actions deployments, set the repository variable
`POSTGRES_UPGRADE_PRESERVE_IMAGES` to `true` to skip image cleanup during the
PostgreSQL upgrade. Keep it enabled until the owner authorizes ending image
retention. This setting applies to the deployment workflows, not manual scripts.

## Performance Tuning

### PostgreSQL

For production workloads, tune PostgreSQL in `docker/postgres/postgresql.conf`:

- `shared_buffers` - 25% of available RAM
- `effective_cache_size` - 50-75% of available RAM
- `work_mem` - Depends on query complexity
- `max_connections` - Based on application needs

### Valkey

Adjust memory and persistence settings:

- `VALKEY_MAXMEMORY` - Based on dataset size
- Eviction policy - Choose based on use case
- Persistence - Balance between durability and performance

### Keycloak

Optimize for production:

- Enable caching (Infinispan)
- Configure connection pooling
- Set appropriate session timeouts
- Enable CDN for static assets

## Related Documentation

- Docker Compose: [Documentation](https://docs.docker.com/compose/)
- PostgreSQL Docker: [Docker Hub](https://hub.docker.com/_/postgres)
- Valkey: [GitHub](https://github.com/valkey-io/valkey)
- Keycloak: [Documentation](https://www.keycloak.org/documentation)

## Next Steps

After infrastructure is running:

1. **Verify all services** are healthy
2. **Import Keycloak realm** if not auto-imported
3. **Proceed to Step 2.2** - Database Schema Implementation
4. **Set up development environment** for frontend and API
