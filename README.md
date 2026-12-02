# Backend Development for Frontend Developers

A NestJS + PostgreSQL REST API for user accounts (registration with email confirmation, sign-in, roles) and file transformation, built step by step as a backend learning project (work in progress).

## Prerequisites

- Node.js 20.20.2 (pinned in `.nvmrc`)
- Docker Desktop, running (it hosts the database)

## First-time setup

1. `npm install`
2. `cp .env.example .env` (`.env` is git-ignored), then open it and set your own `POSTGRES_PASSWORD`. `DATABASE_URL` repeats the three `POSTGRES_*` values, so change them together.
3. `docker compose up -d` starts Postgres in the background.

## Run

```bash
docker compose up -d     # the database must be running (does nothing if it already is)
npm run start:dev        # the API on http://localhost:3000, restarts when files change
```

Stop the API with `Ctrl+C`. The database keeps running until you stop it (see below).

## Database

Postgres runs in Docker. Its data lives in a named volume, so it survives stopping and removing the container.

| Goal                                   | Command                                                                           |
| -------------------------------------- | --------------------------------------------------------------------------------- |
| Start it (also after `stop` or `down`) | `docker compose up -d`                                                            |
| Check that it is running               | `docker compose ps`                                                               |
| Open a SQL shell (`\q` to leave)       | `docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'` |
| Follow the logs (`Ctrl+C` to leave)    | `docker compose logs -f postgres`                                                 |
| Stop it, keep the data                 | `docker compose stop`                                                             |
| Remove the container, keep the data    | `docker compose down`                                                             |
| Stop it, wipe the data                 | `docker compose down -v`                                                          |

### Troubleshooting

- **A `docker compose` command cannot reach Docker:** start Docker Desktop and try again.
- **Port 5432 is already in use:** another Postgres holds it, either a local install or an old container (see `docker ps`). Stop that one, or change the left number under `ports` in `docker-compose.yml` (for example `"5433:5432"`) and use 5433 in `DATABASE_URL`.
- **Login fails after you edited `POSTGRES_*` in `.env`:** Postgres reads those values only when it creates the volume for the first time. Run `docker compose down -v`, then `docker compose up -d` (this wipes the data).

## Checks (the same ones CI runs)

```bash
npm run build && npm run lint && npm run format:check && npm test && npm run test:e2e
```
