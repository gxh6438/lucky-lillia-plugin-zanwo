// 点赞回复文案，沿用原 AstrBot 插件的模板
const SUCCESS_RESPONSES = [
  '👍{total_likes}',
  '赞了赞了',
  '点赞成功！',
  '给{username}点了{total_likes}个赞',
  '赞送出去啦！一共{total_likes}个哦！',
  '为{username}点赞成功！总共{total_likes}个！',
  '点了{total_likes}个，快查收吧！',
  '赞已送达，请注意查收~ 一共{total_likes}个！',
  '给{username}点了{total_likes}个赞，记得回赞哟！',
  '赞了{total_likes}次，看看收到没？',
  '点了{total_likes}赞，没收到可能是我被风控了',
]

const LIMIT_RESPONSES = [
  '今天给{username}的赞已达上限',
  '赞了那么多还不够吗？',
  '{username}别太贪心哟~',
  '今天赞过啦！',
  '今天已经赞过啦~',
  '已经赞过啦~',
  '还想要赞？不给了！',
  '已经赞过啦，别再点啦！',
]

const STRANGER_RESPONSES = [
  '不加好友不赞',
  '我和你有那么熟吗？',
  '你谁呀？',
  '你是我什么人凭啥要我赞你？',
  '不想赞你这个陌生人',
  '我不认识你，不赞！',
  '加我好友了吗就想要我赞你？',
  '滚！',
]

const PERMISSION_RESPONSE = '你设了权限不许陌生人赞你'

function pick(list) {
  return list[Math.floor(Math.random() * list.length)]
}

function fill(template, username, total) {
  return template.replaceAll('{username}', username).replaceAll('{total_likes}', String(total))
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function userIdOf(id) {
  return /^\d+$/.test(id) ? Number(id) : id
}

function classifyError(error) {
  const message = String(error?.message ?? error ?? '')
  if (/已达|上限|超过|limit|exceed/i.test(message)) return 'limit'
  if (/权限|隐私|permission|forbidden/i.test(message)) return 'permission'
  return 'other'
}

async function nicknameOf(nt, id) {
  if (typeof nt.getStrangerInfo !== 'function') return '未知用户'
  try {
    const info = await nt.getStrangerInfo({ user_id: userIdOf(id) })
    return info?.nickname || info?.nick || '未知用户'
  } catch {
    return '未知用户'
  }
}

/** 给单个 QQ 号点赞，返回本次结果与回复文案 */
export async function likeOne(nt, id, config) {
  const username = await nicknameOf(nt, id)
  const step = clamp(Math.round(config.batchSize) || 10, 1, 10)
  const limit = clamp(Math.round(config.maxLikes) || 50, 1, 50)

  let total = 0
  let reason = ''
  while (total < limit) {
    const times = Math.min(step, limit - total)
    try {
      // 复用宿主 NTQQ 原生能力根上的 OneBot 兼容动作 send_like
      await nt.sendLike({ user_id: userIdOf(id), times })
      total += times
    } catch (error) {
      reason = classifyError(error)
      break
    }
  }

  let reply
  if (total > 0) {
    reply = fill(pick(SUCCESS_RESPONSES), username, total)
  } else if (reason === 'limit') {
    reply = fill(pick(LIMIT_RESPONSES), username, total)
  } else if (reason === 'permission') {
    reply = fill(PERMISSION_RESPONSE, username, total)
  } else {
    reply = fill(pick(STRANGER_RESPONSES), username, total)
  }

  return { id, total, reply }
}

/** 依次给多个 QQ 号点赞 */
export async function likeMany(nt, targets, config) {
  const results = []
  for (const id of targets) {
    results.push(await likeOne(nt, id, config))
  }
  return results
}
