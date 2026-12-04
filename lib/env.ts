export function positiveInteger(name: string, fallback: number) {
  const configured = process.env[name];
  if (configured === undefined) return fallback;

  const value = Number(configured);
  if (!Number.isInteger(value) || value < 1 || value > 2_147_483_647) {
    throw new Error(`${name} must be a positive 32-bit integer`);
  }
  return value;
}
