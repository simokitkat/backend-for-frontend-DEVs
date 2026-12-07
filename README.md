# Backend Development for Frontend Developers

A NestJS + PostgreSQL REST API for user accounts (registration with email confirmation, sign-in, roles) and file transformation, built step by step as a backend learning project (work in progress).

## Prerequisites

- Node.js 20.20.2 (pinned in `.nvmrc`)
- Docker Desktop, running (it hosts the two databases)

## First-time setup

The project uses two Postgres databases: a **dev** database for the API and a separate **test** database for the e2e tests, so running the tests can never touch your dev data (details in [Database](#database)).

1. `npm install`
2. `cp .env.example .env` (`.env` is git-ignored), then open it and set your own `POSTGRES_PASSWORD`. `DATABASE_URL` and `TEST_DATABASE_URL` repeat the `POSTGRES_*` values (user, password, database name), so change them together. The test database name must contain `test`.
3. `docker compose up -d` starts both databases in the background.
4. `npx prisma generate` creates the typed database client in `src/generated`. That folder is git-ignored, so every fresh clone needs this step.
5. `npx prisma migrate dev` creates the tables in the dev database.
6. `npx prisma migrate deploy --config prisma7.test.config.ts` creates the tables in the test database.

To check that everything works, run `npm test` and `npm run test:e2e`. Both should pass.

What the keys in `.env` mean:

| Key                                  | Meaning                                                                                             |
| ------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `POSTGRES_USER`, `POSTGRES_PASSWORD` | The login of both databases. Docker Compose passes them to both containers.                         |
| `POSTGRES_DB`                        | The name of the dev database.                                                                       |
| `DATABASE_URL`                       | How the API connects to the dev database (port 5432).                                               |
| `POSTGRES_TEST_DB`                   | The name of the test database. It must contain `test`.                                              |
| `TEST_DATABASE_URL`                  | How the e2e tests, and the test-database migrate command, connect to the test database (port 5433). |
| `PORT`                               | The port the API listens on (3000 if you leave it out).                                             |

## Run

```bash
docker compose up -d     # the dev database must be running (does nothing if it already is)
npm run start:dev        # the API on http://localhost:3000, restarts when files change
```

The API needs the dev database running and migrated (setup steps 3 and 5). It never uses the test database. Stop the API with `Ctrl+C`. The databases keep running until you stop them (see below).

## Database

Two Postgres containers run in Docker (both `postgres:18`):

|                                  | Dev database                  | Test database                                               |
| -------------------------------- | ----------------------------- | ----------------------------------------------------------- |
| Compose service                  | `postgres`                    | `postgres-test`                                             |
| Port on your machine             | 5432                          | 5433                                                        |
| Database name                    | `POSTGRES_DB`                 | `POSTGRES_TEST_DB` (must contain `test`)                    |
| Connection URL                   | `DATABASE_URL`                | `TEST_DATABASE_URL`                                         |
| Used by                          | the API (`npm run start:dev`) | the e2e tests (`npm run test:e2e`)                          |
| Tables created by                | `npx prisma migrate dev`      | `npx prisma migrate deploy --config prisma7.test.config.ts` |
| Look at it in the browser        | `npx prisma studio`           | `npx prisma studio --config prisma7.test.config.ts`         |
| Data after `docker compose down` | kept (named volume `pgdata`)  | gone (no named volume)                                      |

The dev data lives in a named volume, so it survives stopping and removing the container. The test database is disposable: `docker compose stop` and `start` keep its data, but removing the container (`docker compose down`) empties it. That is fine for tests, but you must create its tables again (see [Migrations](#migrations)).

### Docker commands

| Goal                                                                   | Command                                                                                |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Start both databases (also after `stop` or `down`)                     | `docker compose up -d`                                                                 |
| Start only the test database                                           | `docker compose up -d postgres-test`                                                   |
| Check what is running                                                  | `docker compose ps`                                                                    |
| Open a SQL shell in the dev database (`\q` to leave)                   | `docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'`      |
| Open a SQL shell in the test database                                  | `docker compose exec postgres-test sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'` |
| Follow the logs (`Ctrl+C` to leave)                                    | `docker compose logs -f postgres` (or `postgres-test`)                                 |
| Stop both, keep the data                                               | `docker compose stop`                                                                  |
| Remove the containers (dev data is kept, the test database is emptied) | `docker compose down`                                                                  |
| Remove the containers and wipe both databases                          | `docker compose down -v`                                                               |

After a `down`, run the migrate command for the test database again. After a `down -v`, run both (see [Migrations](#migrations)).

### Looking at the data (Prisma Studio)

Prisma Studio shows the tables of a database in your browser. Each command opens its own database, opens the page in your browser, and prints the address (for example `Prisma Studio is running at: http://localhost:51212`). `Ctrl+C` stops it.

| Database | Command                                             | Container that must be running |
| -------- | --------------------------------------------------- | ------------------------------ |
| Dev      | `npx prisma studio`                                 | `postgres`                     |
| Test     | `npx prisma studio --config prisma7.test.config.ts` | `postgres-test`                |

- Studio may open on `_prisma_migrations`, Prisma's own record of the migrations it applied. Pick `users` to see the accounts.
- You can run both at once. The second one takes another free port, so use the address each one prints (or choose the ports yourself, for example `--port 5555` and `--port 5556`).
- Studio can edit and delete rows, so be careful in the dev database.

### Migrations

A migration is a SQL file in `prisma/migrations/` that creates or changes tables. Every database needs them applied:

| Database | Command                                                     | Run it                                                                                                                              |
| -------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Dev      | `npx prisma migrate dev`                                    | in first-time setup, and after you pull new migrations                                                                              |
| Test     | `npx prisma migrate deploy --config prisma7.test.config.ts` | in first-time setup, after you pull new migrations, and whenever the test database was recreated (`docker compose down`, then `up`) |

Also run `npx prisma generate` whenever `prisma/schema.prisma` changes, for example after a pull that touches it.

- `migrate dev` is the development command: it applies pending migrations, and if you edited `schema.prisma` it also creates a new one.
- `migrate deploy` only applies migration files that already exist, and does nothing when the database is up to date. CI uses it too.
- `--config prisma7.test.config.ts` makes Prisma read `TEST_DATABASE_URL` instead of `DATABASE_URL`.

### Changing the schema

1. Edit `prisma/schema.prisma`.
2. `npx prisma migrate dev --name what_changed` creates a new folder in `prisma/migrations/` and applies it to the dev database.
3. `npx prisma generate` refreshes the client. `migrate dev` does not do this by itself.
4. `npx prisma migrate deploy --config prisma7.test.config.ts` applies the migration to the test database.
5. `npm test` and `npm run test:e2e` show whether anything broke.
6. Keep the new migration folder in the same commit as the `schema.prisma` change: CI and everyone else apply the migrations from it.

## Tests

|                          | Unit tests                                                      | e2e (end-to-end) tests                                                                                 |
| ------------------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Command                  | `npm test`                                                      | `npm run test:e2e`                                                                                     |
| Files                    | `src/**/*.spec.ts`, next to the code                            | `test/*.e2e-spec.ts`                                                                                   |
| What they do             | check one piece on its own, for example the registration schema | start the whole app, send it real HTTP requests (Supertest), then check the responses and the database |
| Docker containers needed | none                                                            | only `postgres-test`                                                                                   |
| Also needed              | nothing (no `.env`, no database)                                | the test database has its tables, and `TEST_DATABASE_URL` is set in `.env`                             |

The e2e tests start the app inside the test process. You do not run `npm run start:dev` for them, and the dev database does not need to run either. The tests empty the `users` table before each test, so afterwards the test database holds only what the last test left. To look at it, open it in [Prisma Studio](#looking-at-the-data-prisma-studio).

To run the e2e tests:

```bash
docker compose up -d postgres-test                          # does nothing if it is already running
npx prisma migrate deploy --config prisma7.test.config.ts   # does nothing if the tables are up to date
npm run test:e2e
```

Safety net: `vitest.config.e2e.ts` stops with an error unless `TEST_DATABASE_URL` is set and its database name contains `test`. It then hands that URL to the app as its `DATABASE_URL`, so the e2e tests only ever use the test database.

If a test fails to start, see [Troubleshooting](#troubleshooting).

## Checks (the same ones CI runs)

```bash
npm run build && npm run lint && npm run format:check && npm test && npm run test:e2e
```

Only the last one needs a database: the test database must be running and migrated (see [Tests](#tests)).

## CI

`.github/workflows/ci.yml` runs on every pull request and on every push to `main`. GitHub starts a throwaway Postgres next to the job (a service container) and the workflow sets `TEST_DATABASE_URL` itself, so CI needs neither your `.env` nor your containers. It runs, in this order: `npm ci`, `npx prisma generate`, build, lint, format check, unit tests, `npx prisma migrate deploy --config prisma7.test.config.ts` (creates the tables in that throwaway database), e2e tests.

## Troubleshooting

| If you see                                                                          | What to do                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A `docker compose` command cannot reach Docker                                      | Start Docker Desktop and try again.                                                                                                                                                                                                                                                                 |
| Port 5432 or 5433 is already in use                                                 | Another Postgres holds it, either a local install or an old container (see `docker ps`). Stop that one, or change the left number under `ports` for that service in `docker-compose.yml` (for example `"5434:5432"`) and use the same number in `DATABASE_URL` (dev) or `TEST_DATABASE_URL` (test). |
| Prisma error `P1000` (login fails) after you edited `POSTGRES_*` in `.env`          | Postgres reads those values only when it creates its data for the first time. Run `docker compose down -v`, then `docker compose up -d` (this wipes both databases), then repeat setup steps 5 and 6.                                                                                               |
| Prisma error `P1001` (cannot reach the database)                                    | The container is not running (`docker compose ps`), or the port in the URL is wrong.                                                                                                                                                                                                                |
| `npm run build` fails with errors such as `Property '$disconnect' does not exist`   | The database client is missing or outdated. Run `npx prisma generate`.                                                                                                                                                                                                                              |
| An e2e test fails with ``The table `public.users` does not exist``                  | The test database is empty. Run `npx prisma migrate deploy --config prisma7.test.config.ts`.                                                                                                                                                                                                        |
| `npm run test:e2e` stops with `Your test database url is missing in the .env file!` | Add `TEST_DATABASE_URL` to `.env` (copy the line from `.env.example`).                                                                                                                                                                                                                              |
| `npm run test:e2e` stops with `The tests must use the test database only`           | The database name in `TEST_DATABASE_URL` must contain `test`.                                                                                                                                                                                                                                       |
