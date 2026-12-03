import { open } from 'node:fs/promises'
import { UsageProviderError } from '../provider.ts'

export async function readBoundedUtf8(file: string, maxBytes: number, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  try {
    const handle = await open(file, 'r')
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.size > maxBytes) throw new UsageProviderError('invalid-response')
      let buffer = Buffer.alloc(info.size + 1)
      let size = 0
      while (size < maxBytes + 1) {
        signal.throwIfAborted()
        if (size === buffer.length) {
          const larger = Buffer.alloc(Math.min(buffer.length * 2, maxBytes + 1))
          buffer.copy(larger)
          buffer = larger
        }
        const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size)
        if (!bytesRead) break
        size += bytesRead
      }
      signal.throwIfAborted()
      if (size > maxBytes) throw new UsageProviderError('invalid-response')
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size))
      } catch {
        throw new UsageProviderError('invalid-response')
      }
    } finally {
      await handle.close()
    }
  } catch (error) {
    signal.throwIfAborted()
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') throw new UsageProviderError('unavailable')
    throw error
  }
}
