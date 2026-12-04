# url-shortner
this is a project to learn how to build a URL shortner
# Shortly

A Docker-only URL shortener built with Next.js, TypeScript, PostgreSQL, and Redis.

## Run

Requirements: Docker Desktop with Compose.

```bash
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000). The app, PostgreSQL, and Redis all run as Compose services; no local Node.js installation is required.

To stop the services:

```bash
docker compose down
```

To remove persisted PostgreSQL and Redis data as well:

```bash
docker compose down -v
```

## Services

- `app`: Next.js production server on port 3000
- `postgres`: PostgreSQL 16 with the URL schema initialized from `db/init.sql`
- `redis`: Redis 7 used as a URL lookup cache
