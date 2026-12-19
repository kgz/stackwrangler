export type SingleFlight<T> = {
  /** Joins the current run, or starts one. */
  run(start: () => Promise<T>): Promise<T>
  /**
   * Frees the slot so the next run() starts fresh instead of joining a hung
   * run. At most one abandoned run is tracked (≤2 alive); while it is still
   * pending a further abandon is refused. Its late result skips onFresh.
   */
  abandon(): boolean
}

export function singleFlight<T>(onFresh: (value: T) => void): SingleFlight<T> {
  let current: Promise<T> | null = null
  let abandoned: Promise<T> | null = null
  return {
    run(start) {
      if (current) return current
      const p: Promise<T> = start()
        .then((value) => {
          if (abandoned !== p) onFresh(value)
          return value
        })
        .finally(() => {
          if (current === p) current = null
          if (abandoned === p) abandoned = null
        })
      current = p
      return p
    },
    abandon() {
      if (!current || abandoned) return false
      abandoned = current
      current = null
      return true
    },
  }
}
