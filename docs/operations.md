# Operations checklist

- [ ] `JWT_SECRET` is a long random value, different per environment
- [ ] API served over HTTPS only; `CORS_ORIGIN` set only if the web app is served from another address
- [ ] Daily `pg_dump` to storage outside the server, kept 30 days
- [ ] Restore tested at least once per month into a scratch database (`pg_restore`, then `pnpm test` against it is not enough: open the dashboard and compare cash balance)
- [ ] Error monitoring (e.g. Sentry) wired into the API and web before the pilot
- [ ] Production logs are JSON (`NODE_ENV=production`)
- [ ] `TRUST_PROXY` or `CLIENT_IP_HEADER` set for the host (login limits use the client IP; see [deploy.md](deploy.md))
- [ ] `DEMO_MODE` is not set
- [ ] Login limiter state is in memory: run one API instance, or move it to Redis/Postgres before scaling out
