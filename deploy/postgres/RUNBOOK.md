# PostgreSQL 15 + pgvector — NVMe + pgBackRest Runbook

> **HA:** the production topology is Patroni-managed primary + sync standby
> behind pgbouncer — see [`RUNBOOK-HA.md`](RUNBOOK-HA.md) for failover,
> drill, and PITR procedures, and `deploy/postgres/feex-postgres.nomad.hcl`.

Dedicated, isolated PostgreSQL for the World Model (system of record).
**Never** run `postgresml` or other in-database ML engines inside this
container — inference stays in GPUStack/Cog (Invariant #1).

## Layout

| Path | Purpose |
| :--- | :--- |
| `/nvme/pgdata` | PGDATA on dedicated NVMe (ext4/xfs, `noatime`) |
| `/etc/postgresql/feex.conf` | `postgresql.feex.conf` drop-in (this repo) |
| `/etc/pgbackrest/pgbackrest.conf` | stanza `feex` → S3/MinIO repo |
| `/nvme/pgwal` (optional) | separate NVMe for WAL if the host has two |

## Bootstrap

```bash
# 1. Format + mount NVMe
mkfs.ext4 -L pgdata /dev/nvme0n1
mkdir -p /nvme/pgdata && mount /dev/nvme0n1 /nvme/pgdata

# 2. Install PG15 + pgvector + pgBackRest
apt install postgresql-15 postgresql-15-pgvector pgbackrest

# 3. Configure
install -m 0640 deploy/postgres/postgresql.feex.conf /etc/postgresql/15/main/conf.d/feex.conf
install -m 0600 deploy/postgres/pgbackrest.conf /etc/pgbackrest/pgbackrest.conf
chown postgres:postgres /etc/pgbackrest/pgbackrest.conf

# 4. Init + start
sudo -u postgres /usr/lib/postgresql/15/bin/initdb -D /nvme/pgdata
systemctl enable --now postgresql@15-main

# 5. Create extensions + stanza
sudo -u postgres psql -c "CREATE EXTENSION vector;"
pgbackrest --stanza=feex --type=full backup
```

## Continuous archiving

`archive_mode=on` + `archive_command` push every completed WAL segment to
the repo immediately; `archive_timeout=300` bounds RPO to ~5 minutes even
on idle databases. Verify:

```bash
pgbackrest --stanza=feex check
pgbackrest --stanza=feex info   # WAL archive should show continuous coverage
```

## Backup schedule (cron/systemd timer)

```cron
# Differential every 6h, full weekly (adjust retention in pgbackrest.conf)
0 */6 * * * pgbackrest --stanza=feex --type=diff backup
0 3 * * 0 pgbackrest --stanza=feex --type=full backup
```

## Restore drill

`scripts/validate/pg-restore-drill.sh` automates a full backup→scratch-restore→
verify drill against the `feex` stanza (never touches live PGDATA). See
`docs/INFRA-LIVE-VALIDATION.md` for prerequisites and env vars.

## Point-in-time restore dry run

```bash
# On a scratch host/volume — never against the live PGDATA.
pgbackrest --stanza=feex --type=time "--target=2026-12-06 02:00:00" --target-action=promote restore
```

World Model tables are append-mostly; the restore does not lock them —
reads continue against the old volume until cutover. Validate row counts
against `world_model_projects` before promoting DNS/service discovery.

## Health

- Nomad/Postgres check: `pg_isready -h <host> -p 5432`
- Archive lag: `SELECT now() - pg_last_xact_replay_timestamp()` on replicas,
  or watch `pgbackrest info` `archive-min/max` coverage.
