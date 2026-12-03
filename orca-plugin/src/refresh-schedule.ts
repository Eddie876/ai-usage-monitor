const refreshIntervalMs = 60_000

export function createRefreshSchedule(refresh: (signal: AbortSignal) => Promise<void>) {
  let nextAt = 0
  let active: AbortController | undefined
  let disposed = false

  function update(eligible: boolean, now: number, immediate: boolean): void {
    if (disposed) return
    if (!eligible) {
      nextAt = 0
      active?.abort()
      return
    }
    if (active || (!immediate && now < nextAt)) return

    const request = new AbortController()
    active = request
    nextAt = now + refreshIntervalMs
    const complete = () => { active = undefined }
    void Promise.resolve().then(() => {
      request.signal.throwIfAborted()
      return refresh(request.signal)
    }).then(complete, complete)
  }

  return {
    tick(eligible: boolean, now: number) { update(eligible, now, false) },
    refreshNow(eligible: boolean, now: number) { update(eligible, now, true) },
    dispose() {
      disposed = true
      active?.abort()
    },
  }
}
