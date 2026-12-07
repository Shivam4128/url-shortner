import { createBloomFilter } from "./bloom-filter";
import { getPostgres } from "./db";

// Reserve the final bit of the bitmap for the readiness marker.
const options = { id: "short-urls-v1", k: 7, m: 999_999, n: 100_000 };

export async function recordShortCode(code: string): Promise<void> {
  const filter = await createBloomFilter(options);
  await filter.check(code);
}

export async function shortCodeMightExist(code: string): Promise<boolean> {
  const filter = await createBloomFilter(options);
  const result = await filter.mightContain(code);
  if (result !== null) return result;

  return getPostgres().transaction(async (client) => {
    // Wait for pending inserts and prevent new ones until the snapshot is published.
    await client.execute("LOCK TABLE urls IN SHARE ROW EXCLUSIVE MODE");
    const current = await filter.mightContain(code);
    if (current !== null) return current;

    async function* existingCodes() {
      let after: string | null = null;
      while (true) {
        const { rows }: { rows: { short_url: string }[] } = await client.execute(
          `SELECT short_url FROM urls WHERE ($1::text IS NULL OR short_url > $1)
           ORDER BY short_url LIMIT 1000`,
          [after],
        );
        for (const row of rows) yield row.short_url;
        if (rows.length < 1000) return;
        after = rows[rows.length - 1].short_url;
      }
    }

    await filter.replaceFrom(existingCodes());
    return (await filter.mightContain(code)) ?? true;
  });
}
