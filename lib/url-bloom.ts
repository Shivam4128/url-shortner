import { createBloomFilter } from "./bloom-filter";

// Keep the existing filter layout, including the reserved final bit.
const options = { id: "short-urls-v1", k: 7, m: 999_999, n: 100_000 };

export async function recordShortCode(code: string): Promise<void> {
  const filter = await createBloomFilter(options);
  await filter.check(code);
}

export async function shortCodeMightExist(code: string): Promise<boolean> {
  const filter = await createBloomFilter(options);
  return filter.mightContain(code);
}
