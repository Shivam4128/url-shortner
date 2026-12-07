import { createHash } from "node:crypto";
import { getRedis } from "./redis";

const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
const CONFIG_PREFIX = "bloom:config:";
const BITS_PREFIX = "bloom:bits:";

const CHECK_AND_SET_SCRIPT = `
local present = 1
for i = 1, #ARGV do
  if redis.call("GETBIT", KEYS[1], ARGV[i]) == 0 then
    present = 0
  end
end

if present == 0 then
  for i = 1, #ARGV do
    redis.call("SETBIT", KEYS[1], ARGV[i], 1)
  end
end

return present
`;

export type BloomFilterOptions = {
  /** Number of hash functions. */
  k: number;
  /** Number of bits in the filter. */
  m: number;
  /** Expected number of insertions, retained as filter metadata. */
  n: number;
  /** Optional namespace. The omitted ID always addresses the default filter. */
  id?: string;
  /** Maximum bitmap size in bytes. Defaults to BLOOM_FILTER_MAX_BYTES or 64 MiB. */
  maxBytes?: number;
};

type StoredFilter = Pick<BloomFilterOptions, "k" | "m" | "n">;

export class BloomFilterStorageLimitError extends Error {
  constructor(public readonly requestedBytes: number, public readonly maxBytes: number) {
    super(`Bloom filter requires ${requestedBytes} bytes, exceeding the ${maxBytes}-byte limit`);
    this.name = "BloomFilterStorageLimitError";
  }
}

function validatePositiveInteger(name: string, value: number) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) {
    throw new Error(`${name} must be a positive 32-bit integer`);
  }
}

function configuredMaxBytes() {
  const value = process.env.BLOOM_FILTER_MAX_BYTES;
  if (value === undefined) return DEFAULT_MAX_BYTES;

  const parsed = Number(value);
  validatePositiveInteger("BLOOM_FILTER_MAX_BYTES", parsed);
  return parsed;
}

function validateFilter(filter: StoredFilter, maxBytes: number) {
  validatePositiveInteger("k", filter.k);
  validatePositiveInteger("m", filter.m);
  validatePositiveInteger("n", filter.n);
  validatePositiveInteger("maxBytes", maxBytes);

  const requestedBytes = Math.ceil(filter.m / 8);
  if (requestedBytes > maxBytes) {
    throw new BloomFilterStorageLimitError(requestedBytes, maxBytes);
  }
}

function namespaceFor(id: string | undefined) {
  if (id === undefined) return "default";
  if (id.length === 0) throw new Error("id must not be empty");
  return createHash("sha256").update(id).digest("hex");
}

function offsets(value: string | Uint8Array, filter: StoredFilter) {
  const digest = createHash("sha256").update(value).digest();
  const first = digest.readUInt32BE(0);
  const step = digest.readUInt32BE(4) || 1;
  const result: string[] = [];
  let offset = first % filter.m;

  for (let index = 0; index < filter.k; index += 1) {
    result.push(String(offset));
    offset = (offset + step) % filter.m;
  }

  return result;
}

export class BloomFilter {
  readonly k: number;
  readonly m: number;
  readonly n: number;
  readonly id?: string;

  constructor(
    filter: StoredFilter,
    id: string | undefined,
    private readonly bitmapKey: string,
  ) {
    this.k = filter.k;
    this.m = filter.m;
    this.n = filter.n;
    this.id = id;
  }

  /** Atomically checks and records a value. */
  async check(value: string | Uint8Array): Promise<boolean> {
    const positions = offsets(value, this);
    const result = await getRedis().eval(
      CHECK_AND_SET_SCRIPT,
      1,
      this.bitmapKey,
      ...positions,
    );
    return Number(result) === 1;
  }

  /** A missing readiness bit means the filter cannot rule out membership. */
  async mightContain(value: string): Promise<boolean | null> {
    const positions = [String(this.m), ...offsets(value, this)];
    const [ready, ...bits] = await getRedis().call(
      "BITFIELD_RO",
      this.bitmapKey,
      ...positions.flatMap((position) => ["GET", "u1", position]),
    ) as number[];
    return ready === 1 ? bits.every((bit) => bit === 1) : null;
  }

  /** Publish a complete snapshot. The caller must exclude concurrent writers. */
  async replaceFrom(values: AsyncIterable<string>): Promise<void> {
    const bitmap = Buffer.alloc(Math.ceil((this.m + 1) / 8));
    const setBit = (position: number) => {
      bitmap[Math.floor(position / 8)] |= 1 << (7 - position % 8);
    };
    for await (const value of values) {
      for (const position of offsets(value, this)) setBit(Number(position));
    }
    setBit(this.m);
    await getRedis().set(this.bitmapKey, bitmap);
  }
}

/** Get or create a Redis-backed Bloom filter for the supplied namespace. */
export async function createBloomFilter(options: BloomFilterOptions): Promise<BloomFilter> {
  const { k, m, n, id, maxBytes = configuredMaxBytes() } = options;
  const namespace = namespaceFor(id);
  const configKey = `${CONFIG_PREFIX}${namespace}`;
  const bitmapKey = `${BITS_PREFIX}${namespace}`;
  const redis = getRedis();

  let stored = await redis.get(configKey);
  if (stored === null) {
    const requested = { k, m, n } satisfies StoredFilter;
    validateFilter(requested, maxBytes);
    await redis.set(configKey, JSON.stringify(requested), "NX");
    stored = await redis.get(configKey);
  }

  if (stored === null) throw new Error("Unable to initialize Bloom filter metadata");

  let filter: StoredFilter;
  try {
    filter = JSON.parse(stored) as StoredFilter;
  } catch {
    throw new Error(`Invalid Bloom filter metadata for ${id ?? "default"}`);
  }
  validateFilter(filter, maxBytes);

  return new BloomFilter(filter, id, bitmapKey);
}
