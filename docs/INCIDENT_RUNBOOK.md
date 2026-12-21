# StaySphere Incident & Zero-Downtime Operations Runbook

## 1. Automated High-Availability Architecture
- **Database Failover (`src/lib/db/prisma.ts`)**:
  - Primary: Neon PostgreSQL (`DATABASE_URL`).
  - Secondary: Prisma Postgres (`SECONDARY_DATABASE_URL`).
  - Automatic failover triggers on connection errors, and writes are replicated/reconciled.
- **Media & Document Storage (`scripts/ec2-media-server.mjs`)**:
  - Primary object store: Amazon EC2 (`EC2_STORAGE_URL`, backed by 30GB `gp3` EBS at `/var/lib/staysphere/media`).
  - Serverless fallback: If EC2 is unreachable on a read-only serverless host (`VERCEL=1`), uploads fall back to DB-inline storage so no user upload is lost.
- **Scheduled Maintenance Crons (`vercel.json`)**:
  - `02:00 UTC` — `/api/cron/reconcile-payments`: Reconciles pending payment orders.
  - `03:00 UTC` — `/api/cron/expire-holds`: Releases expired bed holds.
  - `04:00 UTC` — `/api/cron/db-sync`: Syncs Primary <-> Secondary databases (`runConditionalDbSync`).
  - `05:00 UTC` — `/api/cron/dispatch-outbox`: Retries pending outbox emails/notifications.
  - `06:00 UTC` — `/api/cron/media-cleanup`: Purges abandoned `PENDING` uploads (>24h) and soft-deleted media (>30d).

---

## 2. Health Monitoring
Check `GET /api/health`:
- `status: "HEALTHY"` -> Primary DB, Secondary DB, and EC2 Media Storage are all reachable.
- `status: "DEGRADED_FAILOVER"` -> Primary DB unreachable; traffic is automatically served by Secondary DB with zero downtime.
- `ec2Storage.healthy: false` -> EC2 Media Server is unreachable.

---

## 3. Incident Recovery Procedures

### A. Primary Database Outage & Recovery
1. **During outage**: No manual action required—`prisma.ts` fails over to `SECONDARY_DATABASE_URL` automatically.
2. **After Primary recovers**:
   - Before running `POST /api/cron/db-sync` (which syncs Primary -> Secondary), verify whether new records were written to Secondary during the outage.
   - Trigger reconciliation via `GET /api/cron/db-sync` (with `Authorization: Bearer <CRON_SECRET>` or `SUPER_ADMIN` session) once Primary is up to date.

### B. EC2 Media Server Down
1. SSH into EC2 (`staysphere-media-server`) or open **EC2 -> Instance Connect**.
2. Check service status and logs:
   ```bash
   sudo systemctl status staysphere-media
   sudo journalctl -u staysphere-media -n 50 --no-pager
   ```
3. Restart service if needed:
   ```bash
   sudo systemctl restart staysphere-media
   curl http://127.0.0.1:4000/health
   ```
4. **Disk full / EBS recovery**:
   - Increase EBS volume size in AWS Console -> **EC2 -> Volumes -> Modify** and run `sudo resize2fs /dev/nvme0n1p1` (or `/dev/xvda1`).
   - Restore from **EC2 -> Snapshots** (enable daily automated snapshots via **Data Lifecycle Manager**).

### C. Failed / Delayed Payments or Emails
- **Payments**: Trigger `GET /api/cron/reconcile-payments` with `CRON_SECRET`.
- **Emails/Notifications**: Trigger `GET /api/cron/dispatch-outbox` with `CRON_SECRET`.
