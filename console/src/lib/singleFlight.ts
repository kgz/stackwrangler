export type SingleFlight<T> = {
  /** Joins the current run, or starts one with a fresh AbortSignal. */
  run(start: (signal: AbortSignal) => Promise<T>): Promise<T>
  /**
   * Aborts the current run and frees the slot so the next run() starts fresh
   * instead of joining a hung run. If `target` is given, only abandons when it
   * is still the current run. At most one abandoned run is tracked (≤2 alive);
   * while it is still pending a further abandon is refused. Its late result
   * skips onFresh.
   */
  abandon(target?: Promise<unknown>, reason?: unknown): boolean
}

export function singleFlight<T>(onFresh: (value: T) => void): SingleFlight<T> {
  let current: { promise: Promise<T>; controller: AbortController } | null = null
  let abandoned: Promise<T> | null = null
  return {
    run(start) {
      if (current) return current.promise
      const controller = new AbortController()
      const promise: Promise<T> = start(controller.signal)
        .then((value) => {
          if (abandoned !== promise && !controller.signal.aborted) onFresh(value)
          return value
        })
        .finally(() => {
          if (current?.promise === promise) current = null
          if (abandoned === promise) abandoned = null
        })
      void promise.catch(() => {})
      current = { promise, controller }
      return promise
    },
    abandon(target, reason) {
      if (!current || abandoned) return false
      if (target !== undefined && current.promise !== target) return false
      const victim = current
      abandoned = victim.promise
      current = null
      victim.controller.abort(
        reason ?? new DOMException('Topology load timed out', 'AbortError'),
      )
      return true
    },
  }
}
