/** 点赞额度的日期、读取与落盘：同一 QQ 号每天累计，达到上限后当天不再点赞 */
export function todayKey(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export function usedToday(record, id, today = todayKey()) {
  const entry = record?.likes?.[String(id)]
  if (!entry || entry.date !== today) return 0
  return Number(entry.count) > 0 ? Number(entry.count) : 0
}

export function quotaOf(record, targets, today = todayKey()) {
  return new Map(targets.map((id) => [String(id), usedToday(record, id, today)]))
}

/** 把本次点赞结果写回 store（只记录有实际点赞的目标） */
export function applyCounts(store, sid, results, today = todayKey()) {
  const record = store.get(sid)
  const likes = { ...(record.likes ?? {}) }
  let changed = false
  for (const result of results) {
    if (!result?.total) continue
    likes[String(result.id)] = { date: today, count: Number(result.used) || result.total }
    changed = true
  }
  if (changed) store.patch(sid, { likes })
  return changed
}
