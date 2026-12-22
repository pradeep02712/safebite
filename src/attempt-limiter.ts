/** Counts attempts per key. After `max` in one window, the key is blocked until the window ends. */
export class AttemptLimiter {
  readonly #attempts = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max = 10,
    private readonly windowMs = 15 * 60_000,
    private readonly maxKeys = 10_000,
  ) {}

  isBlocked(key: string, now = Date.now()): boolean {
    if (this.max <= 0) return true;
    const entry = this.#attempts.get(key);
    return entry !== undefined && entry.resetAt > now && entry.count >= this.max;
  }

  record(key: string, now = Date.now()): void {
    const entry = this.#attempts.get(key);
    if (entry && entry.resetAt > now) {
      entry.count++;
      return;
    }
    this.#attempts.delete(key);
    // Entries are in insertion order, so the first is the oldest. This caps memory under attack.
    if (this.#attempts.size >= this.maxKeys) this.#attempts.delete(this.#attempts.keys().next().value!);
    this.#attempts.set(key, { count: 1, resetAt: now + this.windowMs });
  }

  reset(key: string): void {
    this.#attempts.delete(key);
  }
}
