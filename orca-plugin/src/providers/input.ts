import { UsageProviderError } from '../provider.ts'

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new UsageProviderError('invalid-response')
  }
}

export function sourceText(value: unknown, max = 200): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length > 0 && text.length <= max && !/[\u0000-\u001f\u007f]/.test(text) ? text : null
}

export function isPercent(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
}

export function isoTimestamp(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const date = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value)
  if (!date) return null
  const [year, month, day, hours, minutes, seconds] = date.slice(1).map(Number)
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate() ||
      hours > 23 || minutes > 59 || seconds > 59) return null
  const time = Date.parse(value)
  return Number.isSafeInteger(time) && time > 0 ? time : null
}
