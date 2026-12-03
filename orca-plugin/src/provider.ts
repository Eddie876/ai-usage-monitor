import type { ProviderId, UsageFailureCode, UsageSnapshot } from './usage.ts'

export interface UsageProvider {
  readonly id: ProviderId
  readonly refreshMode: 'automatic' | 'manual'
  /** Resolve a normalized snapshot or throw a UsageProviderError. Settle promptly when cancelled. */
  fetchUsage(signal: AbortSignal): Promise<UsageSnapshot>
}

export class UsageProviderError extends Error {
  readonly code: UsageFailureCode

  constructor(code: UsageFailureCode) {
    super(code)
    this.name = 'UsageProviderError'
    this.code = code
  }
}
