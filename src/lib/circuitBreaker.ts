/**
 * Sliding-Window Circuit Breaker with single-probe HALF_OPEN semaphore and timer cleanup.
 * Prevents cascading outages when external services (Razorpay/UPI, Google Maps/OSRM, SMTP) degrade.
 */

export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

export interface CircuitBreakerOptions {
  name: string;
  timeoutMs?: number;            // Max execution time before timing out (default: 8000ms)
  failureThreshold?: number;     // Consecutive or windowed failures before tripping (default: 5)
  resetTimeoutMs?: number;       // Time in OPEN state before trying HALF_OPEN (default: 30000ms)
  windowSize?: number;           // Sliding window ring-buffer capacity (default: 10)
  failureRateThreshold?: number; // Failure ratio [0..1] over full/min window to trip (default: 0.6)
  minWindowSamples?: number;     // Minimum samples before evaluating failure rate (default: 5)
}

export class CircuitBreakerOpenError extends Error {
  constructor(serviceName: string) {
    super(`Service '${serviceName}' circuit breaker is OPEN. Service temporarily unavailable.`);
    this.name = "CircuitBreakerOpenError";
  }
}

export class CircuitBreaker {
  public state: CircuitState = "CLOSED";
  public failureCount = 0;
  public successCount = 0;
  public lastFailureTime = 0;

  private readonly name: string;
  private readonly timeoutMs: number;
  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  private readonly windowSize: number;
  private readonly failureRateThreshold: number;
  private readonly minWindowSamples: number;

  // Fixed-size ring buffer: 1 = failure, 0 = success (O(1) update, no allocations)
  private readonly outcomeWindow: Uint8Array;
  private windowCursor = 0;
  private windowCount = 0;
  private windowFailures = 0;
  private halfOpenProbeInFlight = false;

  constructor(options: CircuitBreakerOptions) {
    this.name = options.name;
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.failureThreshold = options.failureThreshold ?? 5;
    this.resetTimeoutMs = options.resetTimeoutMs ?? 30000;
    this.windowSize = Math.max(4, options.windowSize ?? 10);
    this.failureRateThreshold = options.failureRateThreshold ?? 0.6;
    this.minWindowSamples = Math.min(this.windowSize, options.minWindowSamples ?? Math.max(3, this.failureThreshold));
    this.outcomeWindow = new Uint8Array(this.windowSize);
  }

  public getFailureRate(): number {
    return this.windowCount === 0 ? 0 : this.windowFailures / this.windowCount;
  }

  public async execute<T>(action: () => Promise<T>, fallback?: () => Promise<T>): Promise<T> {
    const now = Date.now();
    let isHalfOpenProbe = false;

    if (this.state === "OPEN") {
      if (now - this.lastFailureTime > this.resetTimeoutMs && !this.halfOpenProbeInFlight) {
        this.state = "HALF_OPEN";
        this.halfOpenProbeInFlight = true;
        isHalfOpenProbe = true;
      } else {
        if (fallback) return fallback();
        throw new CircuitBreakerOpenError(this.name);
      }
    } else if (this.state === "HALF_OPEN") {
      // Single-probe semaphore prevents thundering herd during recovery
      if (this.halfOpenProbeInFlight) {
        if (fallback) return fallback();
        throw new CircuitBreakerOpenError(this.name);
      }
      this.halfOpenProbeInFlight = true;
      isHalfOpenProbe = true;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        action(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`[CircuitBreaker: ${this.name}] Request timed out after ${this.timeoutMs}ms`)),
            this.timeoutMs
          );
        }),
      ]);

      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure();
      if (fallback) {
        return fallback();
      }
      throw error;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (isHalfOpenProbe) {
        this.halfOpenProbeInFlight = false;
      }
    }
  }

  private recordOutcome(failed: 0 | 1) {
    if (this.windowCount === this.windowSize) {
      this.windowFailures -= this.outcomeWindow[this.windowCursor];
    } else {
      this.windowCount++;
    }
    this.outcomeWindow[this.windowCursor] = failed;
    this.windowFailures += failed;
    this.windowCursor = (this.windowCursor + 1) % this.windowSize;
  }

  private resetWindow() {
    this.outcomeWindow.fill(0);
    this.windowCursor = 0;
    this.windowCount = 0;
    this.windowFailures = 0;
  }

  private onSuccess() {
    this.failureCount = 0;
    this.recordOutcome(0);
    if (this.state === "HALF_OPEN") {
      this.successCount++;
      if (this.successCount >= 2) {
        this.state = "CLOSED";
        this.successCount = 0;
        this.resetWindow();
      }
    }
  }

  private onFailure() {
    this.failureCount++;
    this.successCount = 0;
    this.lastFailureTime = Date.now();
    this.recordOutcome(1);

    const rateTripped =
      this.windowCount >= this.minWindowSamples &&
      this.getFailureRate() >= this.failureRateThreshold;

    if (this.state === "HALF_OPEN" || this.failureCount >= this.failureThreshold || rateTripped) {
      this.state = "OPEN";
      console.warn(
        `[CircuitBreaker: ${this.name}] Tripped to OPEN state (consecutive=${this.failureCount}, rate=${(
          this.getFailureRate() * 100
        ).toFixed(0)}%).`
      );
    }
  }
}

// Singletons for primary external services
export const paymentCircuitBreaker = new CircuitBreaker({
  name: "PaymentGateway",
  timeoutMs: 8000,
  failureThreshold: 5,
  resetTimeoutMs: 30000,
});

export const mapsCircuitBreaker = new CircuitBreaker({
  name: "GoogleMapsAPI",
  timeoutMs: 5000,
  failureThreshold: 3,
  resetTimeoutMs: 20000,
});

export const mailerCircuitBreaker = new CircuitBreaker({
  name: "EmailMailer",
  timeoutMs: 10000,
  failureThreshold: 5,
  resetTimeoutMs: 30000,
});
