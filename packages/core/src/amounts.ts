/** Decimal-string amounts without floating point. */

/** "0.50" → 500000n (USD micros, 6 dp). Rejects > 6 decimals, negatives, exponents. */
export function usdToMicros(usd: string): bigint {
  return decimalToUnits(usd, 6);
}

/** 500000n → "0.50" (2 dp minimum, trailing zeros trimmed beyond that). */
export function microsToUsd(micros: bigint): string {
  const neg = micros < 0n;
  const a = neg ? -micros : micros;
  const whole = a / 1_000_000n;
  let frac = (a % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

export function decimalToUnits(v: string, decimals: number): bigint {
  const s = v.trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new RangeError(`not a non-negative decimal: "${v}"`);
  const frac = m[2] ?? "";
  if (frac.length > decimals) throw new RangeError(`"${v}" has more than ${decimals} decimals`);
  return BigInt(m[1]!) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

/** Decimal comparison where "10.0" == "10.00" (HSP rule). */
export function decimalEquals(a: string, b: string, decimals = 18): boolean {
  return decimalToUnits(a, decimals) === decimalToUnits(b, decimals);
}
