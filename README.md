# url-shortner
this is a project to learn how to build a URL shortner
# Shortly

A Docker-only URL shortener built with Next.js, TypeScript, PostgreSQL, and Redis.

## Run

Requirements: Docker Desktop with Compose.

```bash
docker compose up --build --scale app=3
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

- `proxy`: Nginx reverse proxy exposed on port 3000
- `app`: scalable Next.js production server instances (3 in the example)
- `postgres`: PostgreSQL 16 with the URL schema initialized from `db/init.sql`
- `redis`: Redis 7 used as a URL lookup cache

The app instances all use the same PostgreSQL and Redis services. PostgreSQL is
the source of truth for URLs, and Redis is the shared lookup cache, so requests
can be load-balanced between instances without sticky sessions. Change the
instance count with `--scale app=N`:

```bash
docker compose up --build --scale app=5 -d
docker compose ps
```

Each instance has its own PostgreSQL pool. With `POSTGRES_MAX_CLIENTS=10`, five
instances can open up to 50 PostgreSQL connections, so keep the total below the
database server's connection limit (or lower `POSTGRES_MAX_CLIENTS`).

## PostgreSQL access

Import `getPostgres` from `@/lib/db` in server code. It reuses one lazily created
pool per Node.js process. Use `execute` for standalone queries and the
callback's `execute` for all statements in a transaction.

```ts
const postgres = getPostgres();
const result = await postgres.execute<{ long_url: string }>(
  "SELECT long_url FROM urls WHERE short_url = $1",
  [code],
);

await postgres.transaction(async (client) => {
  await client.execute("SELECT id FROM urls WHERE short_url = $1 FOR UPDATE", [code]);
  await client.execute("UPDATE urls SET status = $1 WHERE short_url = $2", [false, code]);
});
```

Await all transaction queries inside the callback. The manager commits on success,
rolls back on error, and returns the client to the pool.

The `urls` table stores the generated path segment in `short_url` and the full
destination in `long_url`. Both columns use `TEXT`. The app supplies a UUID v4
for each new row, and the boolean `status` defaults to true. Compose initializes new
database volumes automatically. For an existing local volume, apply the schema
before starting the updated app. Existing numeric IDs are replaced with UUIDs:

```bash
docker compose exec -T postgres psql -U urlshortener -d urlshortener \
  -v ON_ERROR_STOP=1 --single-transaction -f - < db/init.sql
```

Set the following variables in the server environment or in Compose's local
`.env` file. See `.env.example` for local development values.

| Variable | Purpose | Default |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection URL, including credentials | Local PostgreSQL service in Compose |
| `POSTGRES_QUERY_TIMEOUT_MS` | PostgreSQL statement timeout in milliseconds | 10000 |
| `POSTGRES_WAIT_TIMEOUT_MS` | Time to wait for an available client or a new connection, in milliseconds | 5000 |
| `POSTGRES_MAX_CLIENTS` | Maximum clients per process | 10 |

## Bloom filters

Import `createBloomFilter` from `@/lib/bloom-filter` in server code. The returned
filter uses a Redis bitmap and `check` atomically checks and records a value:

```ts
const filter = await createBloomFilter({ k: 7, m: 1_000_000, n: 100_000 });
const wasPossiblyPresent = await filter.check("some value");
```

The same parameters without an `id` address the default shared filter. Supplying
an `id` creates a separate persistent filter for that ID. Once a filter exists,
its original `k`, `m`, and `n` metadata is reused. `check` returns `false` for a
definitely new value and `true` when the Bloom filter says it may already exist.

The bitmap size is limited by `BLOOM_FILTER_MAX_BYTES` (64 MiB by default); an
oversized filter throws `BloomFilterStorageLimitError` before it is created.

`POST /api/shorten` accepts a JSON `url` and returns `shortCode`, `shortUrl`, and
`originalUrl`. New codes use the first seven hexadecimal characters of the
SHA-1 digest of the normalized URL and retry counter. Existing links continue to
resolve at their original lengths. A read-only Lua check helps avoid unnecessary
database lookups. The PostgreSQL unique constraint resolves collisions, with up
to ten attempts.
After committing the mapping, the API updates the shared bitmap using Lua and
caches the mapping in Redis for one hour.

Redirects query PostgreSQL on cache misses. The bitmap can temporarily omit
committed codes after write failures, restart, or restoration from a snapshot.
These misses cannot hide a committed URL, and requests do not rebuild the bitmap.

## Tests

Run `npm ci` and `npm test` for the local checks. Set `TEST_REDIS_URL` and
`TEST_DATABASE_URL` to isolated test services and initialize the PostgreSQL test
database with `db/init.sql` to also run the Redis and concurrency tests. These
tests insert data into the test services. Set `TEST_APP_URL` to an app instance
connected to the same test services to exercise the HTTP creation and redirect routes.

## Redis access

Import `getRedis` from `@/lib/redis` in server code. It returns the shared
ioredis client for the process. The client opens a connection on the first
command and reuses it for subsequent commands.

```ts
const redis = getRedis();
await redis.set(`short:${code}`, destination, "EX", 3600);
const cachedDestination = await redis.get(`short:${code}`);
```

| Variable | Purpose | Default |
| --- | --- | --- |
| `REDIS_URL` | Redis connection URL, including credentials if required | `redis://redis:6379` |
| `REDIS_CONNECT_TIMEOUT_MS` | Connection timeout in milliseconds | 5000 |
| `REDIS_COMMAND_TIMEOUT_MS` | Command timeout in milliseconds | 2000 |
