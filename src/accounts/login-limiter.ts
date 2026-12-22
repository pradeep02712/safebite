/** Slows password guessing: after `max` failures for a key, further attempts wait until the window ends. */
export class LoginLimiter {
  readonly #failures = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max = 10,
    private readonly windowMs = 15 * 60_000,
    private readonly maxKeys = 10_000,
  ) {}

  isBlocked(key: string, now = Date.now()): boolean {
    const entry = this.#failures.get(key);
    return entry !== undefined && entry.resetAt > now && entry.count >= this.max;
  }

  recordFailure(key: string, now = Date.now()): void {
    const entry = this.#failures.get(key);
    if (entry && entry.resetAt > now) {
      entry.count++;
      return;
    }
    this.#failures.delete(key);
    // Entries are in insertion order, so the first is the oldest. This caps memory under attack.
    if (this.#failures.size >= this.maxKeys) this.#failures.delete(this.#failures.keys().next().value!);
    this.#failures.set(key, { count: 1, resetAt: now + this.windowMs });
  }

  reset(key: string): void {
    this.#failures.delete(key);
  }
}
