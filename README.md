# Backend Development for frontend develops

A NestJS + PostgreSQL REST API for user accounts (registration with email confirmation, sign-in, roles) and file transformation, built step by step as a backend learning project (work in progress).

## Prerequisites

- Node.js 20.20.2 (pinned in `.nvmrc`)
- Docker Desktop (runs the database)

## First-time setup

```bash
npm install
cp .env.example .env     # your local config
docker compose up -d     # starts Postgres
```

## Run

```bash
npm run start:dev
```

## Database

| Goal                   | Command |
| ---------------------- | ------- |
| Open a SQL shell       | ???     |
| Stop it, keep the data | ???     |
| Stop it, wipe the data | ???     |

## Checks (the same ones CI runs)

```bash
npm run build && npm run lint && npm run format:check && npm test && npm run test:e2e
```
