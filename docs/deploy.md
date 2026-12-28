# Deploying

One container serves everything: the web app at `/`, the API under `/api`. It needs a Postgres 16+ database and
HTTPS in front of it (offline mode and "add to home screen" only work over HTTPS).

On every start it applies pending migrations before it accepts traffic.

## Try it locally first

```bash
docker compose up --build                  # http://localhost:8080, empty database
DEMO_MODE=true docker compose up --build   # the same, with the fictional cooperative
```

## Public demo: Vercel + Neon

Vercel serves the web app and runs the API as one function under `/api` ([`vercel.json`](../vercel.json),
[`serverless.ts`](../apps/api/src/demo/serverless.ts)). This way is for the demo only: login limits are counted in
memory, so each running copy of the function counts on its own, and Vercel's free plan is for personal,
non-commercial use. It always runs in demo mode.

1. **Neon**: create a project with Postgres 16 or newer in *AWS Asia Pacific (Singapore)*. Use it for the demo only.
   Copy the connection string with *connection pooling off*: migrations and the demo lock need a direct connection.
2. **Vercel**: Add New > Project, import this repository and leave the root directory and build settings alone.
   Add two environment variables, `DATABASE_URL` (the Neon string) and `JWT_SECRET` (`openssl rand -hex 32`).
   Never put them in a file in this repository.
3. Deploy and open the address. `/api/health` should answer `{"status":"ok","demo":true}`. The first request creates
   the tables and the demo data, so it takes longer.

## Public demo: Render + Neon

[`render.yaml`](../render.yaml) runs the container instead, on Render's free plan. Render may ask for a card to verify
the account. New > Blueprint, pick this repository, and paste the Neon string for `DATABASE_URL`. A free service sleeps
after 15 minutes without visitors and takes about a minute to wake up.

### What demo mode does

- The sign-in page says that it is a demo and offers the three roles as buttons.
- Accounts and passwords cannot be changed, so one visitor cannot lock out the next.
- When the server starts (on Vercel: also while it runs) and the data is more than a day old, **the database is emptied** and filled again, so the
  charts always end today. It refuses to start if the database holds any cooperative besides the fictional one.

## A real cooperative

Do not use the demo or a free plan for this: a separate database with backups, a service that does not sleep, and
`DEMO_MODE` left out. Then go through [operations.md](operations.md). Creating the cooperative and its first treasurer
still happens directly in the database.

## Settings

| Variable | Needed | Meaning |
|---|---|---|
| `DATABASE_URL` | yes | Direct Postgres connection string |
| `JWT_SECRET` | yes | Long random value, different per environment. Changing it signs everybody out |
| `DEMO_MODE` | no | `true` for the public demo only |
| `CLIENT_IP_HEADER` | no | Header with the visitor's IP, for hosts whose edge always sets it (`cf-connecting-ip` on Render; set by itself on Vercel) |
| `TRUST_PROXY` | no | Otherwise, the number of proxies in front of the server |
| `CORS_ORIGIN` | no | Only when the web app is served from another address |
| `PORT` | no | Default 3000 |
| `API_RATE_LIMIT` | no | Requests per minute per user, default 300 |

One of `CLIENT_IP_HEADER` or `TRUST_PROXY` has to be right, or the login limits treat all visitors as one.
