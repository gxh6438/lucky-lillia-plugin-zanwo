/** 简单的按 key 冷却表：记录上次执行时间，避免同一用户连续触发点赞 */
export function createCooldown() {
  const last = new Map()

  return {
    /** 距下次可用还剩多少毫秒，0 表示现在可用 */
    remaining(key, seconds) {
      if (!seconds) return 0
      const at = last.get(key) ?? 0
      const left = at + seconds * 1000 - Date.now()
      return left > 0 ? left : 0
    },
    touch(key) {
      last.set(key, Date.now())
      if (last.size <= 500) return
      const cutoff = Date.now() - 3_600_000
      for (const [item, at] of last) {
        if (at < cutoff) last.delete(item)
      }
    },
  }
}
