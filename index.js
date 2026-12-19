import { h, Schema, internalOf } from '@luckylillia-dev/plugin-sdk'
import { likeMany } from './src/like.js'
import { registerHarnessTool } from './src/harness.js'
import { ZanwoStore } from './src/store.js'
import { createCooldown } from './src/cooldown.js'

export const name = 'zanwo'
export const inject = ['bots', 'commands']

const DEFAULTS = {
  likeMe: true,
  likeAt: true,
  likeQq: true,
  subscribe: true,
  subscribeList: true,
  whoLikedBot: true,
  autoLike: false,
  harnessMode: false,
  harnessTool: true,
  toolAllowSelf: true,
  toolAllowQq: false,
  toolPolicy: 'ask',
  whiteListGroups: [],
  maxLikes: 10,
  maxTargets: 1,
  cooldownSeconds: 60,
  batchSize: 10,
}

const NTQQ_ONLY = '该功能仅支持已登录的 NTQQ 账号（需先安装 NTQQ 协议插件）'

export const Config = Schema.object({
  likeMe: Schema.boolean().default(DEFAULTS.likeMe).description('「赞我」：回复「赞我」给发送者名片点赞'),
  likeAt: Schema.boolean().default(DEFAULTS.likeAt).description('「赞@」：发送「赞@某人」给被 @ 的人点赞，支持同时 @ 多人'),
  likeQq: Schema.boolean().default(DEFAULTS.likeQq).description('「赞+QQ号」：发送「赞123456789」给指定 QQ 号点赞，可用逗号分隔多个（受「单条最多目标数」限制）'),
  subscribe: Schema.boolean().default(DEFAULTS.subscribe).description('订阅点赞：允许 /订阅点赞 与 /取消订阅点赞（仅登记名单，是否自动点赞由「每日自动点赞」开关决定）'),
  subscribeList: Schema.boolean().default(DEFAULTS.subscribeList).description('订阅列表：允许 /订阅点赞列表 查看已订阅用户'),
  whoLikedBot: Schema.boolean().default(DEFAULTS.whoLikedBot).description('谁赞了bot：允许 /谁赞了bot 查看点赞记录（仅管理员）'),
  autoLike: Schema.boolean().default(DEFAULTS.autoLike).description('每日自动点赞：每次点赞后按日期为订阅用户补赞一次（默认关闭，开启即视为主人授权对订阅名单自动点赞）'),
  harnessMode: Schema.boolean()
    .default(DEFAULTS.harnessMode)
    .description('Harness 模式：「赞我 / 赞@ / 赞QQ号」不再直接点赞，而是交给 Harness 由 AI 自主决定是否点赞（需安装 Harness）'),
  harnessTool: Schema.boolean().default(DEFAULTS.harnessTool).description('Harness 工具：向 Harness 注册 like_qq_profile，允许 AI 主动调用点赞'),
  toolAllowSelf: Schema.boolean().default(DEFAULTS.toolAllowSelf).description('Harness 工具：允许 AI 给当前发言人自己点赞'),
  toolAllowQq: Schema.boolean().default(DEFAULTS.toolAllowQq).description('Harness 工具：允许 AI 给明确指定的 QQ 号点赞'),
  toolPolicy: Schema.union([
    Schema.const('allow').description('直接执行'),
    Schema.const('ask').description('每次需主人确认'),
  ])
    .default(DEFAULTS.toolPolicy)
    .description('Harness 工具：AI 调用点赞工具时的确认策略'),
  whiteListGroups: Schema.array(Schema.string())
    .default(DEFAULTS.whiteListGroups)
    .description('群聊白名单（QQ 群号），留空表示所有群聊可用，私聊不受限制'),
  maxLikes: Schema.natural().min(1).max(50).default(DEFAULTS.maxLikes).description('每次给同一个人的点赞上限（QQ 名片赞上限为 50）'),
  maxTargets: Schema.natural().min(1).max(5).default(DEFAULTS.maxTargets).description('单条消息最多点赞的目标数量，超出部分忽略（防止批量刷赞）'),
  cooldownSeconds: Schema.natural().min(0).max(3600).default(DEFAULTS.cooldownSeconds).description('同一用户两次点赞之间的最短间隔（秒），0 表示不限制'),
  batchSize: Schema.natural().min(1).max(10).default(DEFAULTS.batchSize).description('单次点赞请求的数量（QQ 建议 10）'),
})

function normalizeConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const bool = (key) => (typeof source[key] === 'boolean' ? source[key] : DEFAULTS[key])
  const int = (key, min, max) => {
    const value = Number(source[key])
    if (!Number.isFinite(value)) return DEFAULTS[key]
    return Math.min(max, Math.max(min, Math.round(value)))
  }

  return {
    likeMe: bool('likeMe'),
    likeAt: bool('likeAt'),
    likeQq: bool('likeQq'),
    subscribe: bool('subscribe'),
    subscribeList: bool('subscribeList'),
    whoLikedBot: bool('whoLikedBot'),
    autoLike: bool('autoLike'),
    harnessMode: bool('harnessMode'),
    harnessTool: bool('harnessTool'),
    toolAllowSelf: bool('toolAllowSelf'),
    toolAllowQq: bool('toolAllowQq'),
    toolPolicy: source.toolPolicy === 'allow' ? 'allow' : 'ask',
    whiteListGroups: Array.isArray(source.whiteListGroups)
      ? source.whiteListGroups.map((value) => String(value).trim()).filter(Boolean)
      : [],
    maxLikes: int('maxLikes', 1, 50),
    maxTargets: int('maxTargets', 1, 5),
    cooldownSeconds: int('cooldownSeconds', 0, 3600),
    batchSize: int('batchSize', 1, 10),
  }
}

/** 仅当账号是 NTQQ、在线，且 NTQQ 协议插件暴露了点赞能力时返回其 internal */
function ntqqOf(bot) {
  if (!bot || bot.platform !== 'ntqq') return null
  // 1 = ONLINE（@satorijs/protocol 的 Status）
  if (bot.status !== 1) return null
  const nt = internalOf(bot, 'ntqq')
  if (!nt || typeof nt.sendLike !== 'function') return null
  return nt
}

function groupAllowed(session, config) {
  if (!config.whiteListGroups.length) return true
  if (!session.guildId) return true
  return config.whiteListGroups.includes(String(session.guildId))
}

function atTargets(session) {
  const selfId = String(session.selfId)
  const ids = []
  for (const element of session.elements ?? []) {
    if (element?.type !== 'at') continue
    const id = element.attrs?.id == null ? '' : String(element.attrs.id)
    if (!id || id === selfId || id === 'all') continue
    ids.push(id)
  }
  return [...new Set(ids)]
}

/** 解析「赞我」「赞@」「赞+QQ号」，未命中返回 null */
function parseLikeRequest(session, text) {
  const ats = atTargets(session)
  const plain = text.replace(/<at\b[^>]*?\/?>/g, '').trim()
  const compact = plain.replace(/\s+/g, '')

  if (compact === '赞我') {
    return session.userId ? { feature: 'likeMe', targets: [String(session.userId)] } : null
  }
  if (ats.length && compact === '赞') {
    return { feature: 'likeAt', targets: ats }
  }
  const matched = /^赞(\d{5,12}(?:[,，、]\d{5,12})*)$/.exec(compact)
  if (matched) {
    return { feature: 'likeQq', targets: [...new Set(matched[1].split(/[,，、]/))] }
  }
  return null
}

function todayKey() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

const running = new Set()

/** 每天为订阅用户自动点赞一次，同一天只执行一遍 */
async function tickAutoLike(ctx, store, config, bot, nt) {
  if (!config.autoLike) return
  const record = store.get(bot.sid)
  if (!record.subscribers.length || running.has(bot.sid)) return
  const today = todayKey()
  if (record.lastDate === today) return

  running.add(bot.sid)
  try {
    store.patch(bot.sid, { lastDate: today })
    await store.save()
    await likeMany(nt, record.subscribers, config)
  } catch (error) {
    ctx.logger('zanwo').warn(`自动点赞失败：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    running.delete(bot.sid)
  }
}

export async function apply(ctx, rawConfig) {
  let config = normalizeConfig(rawConfig)

  const store = new ZanwoStore(await ctx.storage.dir())
  await store.load()

  // Harness 可选：未安装时 harnessReady 保持 false，「Harness 模式」自动回退为直接点赞
  const harnessReady = { value: false }
  const cooldown = createCooldown()
  registerHarnessTool(ctx, () => config, harnessReady, cooldown)

  // 兼容宿主热更新配置（未整插件重载时）
  ctx.on('internal/update', (next) => {
    config = normalizeConfig(next)
  })

  // 「赞我」「赞@」「赞+QQ号」不带命令前缀，走消息中间件
  ctx.on('bot/message', async (session, next) => {
    if (session.platform !== 'ntqq') return next()
    const text = (session.stripped?.content ?? '').trim()
    if (!text.startsWith('赞')) return next()

    const nt = ntqqOf(session.bot)
    if (!nt) return next()
    if (!groupAllowed(session, config)) return next()

    const request = parseLikeRequest(session, text)
    if (!request || !config[request.feature]) return next()

    // Harness 模式：不直接点赞，把消息交给 Harness，由 AI 自行决定是否调用 like_qq_profile
    if (config.harnessMode && config.harnessTool && harnessReady.value) return next()

    // 防刷：同一用户短时间内重复触发时不再点赞
    const key = `${session.bot.sid}:${session.userId ?? session.channelId}`
    const wait = cooldown.remaining(key, config.cooldownSeconds)
    if (wait > 0) {
      await session.send(h.text(`点赞冷却中，请 ${Math.ceil(wait / 1000)} 秒后再试`))
      return
    }
    cooldown.touch(key)

    const targets = request.targets.slice(0, config.maxTargets)
    const results = await likeMany(nt, targets, config)
    const lines = results.map((item) => item.reply)
    if (request.targets.length > targets.length) lines.push(`单次最多点赞 ${config.maxTargets} 个对象，其余已忽略`)
    const reply = lines.join('\n').trim()
    if (reply) await session.send(h.text(reply))

    void tickAutoLike(ctx, store, config, session.bot, nt)
  })

  ctx.command('订阅点赞', '订阅每日自动点赞').action(async ({ session }) => {
    if (!ntqqOf(session.bot)) return h.text(NTQQ_ONLY)
    if (!config.subscribe) return h.text('订阅点赞功能已在 WebUI 关闭')
    if (!session.userId) return

    const userId = String(session.userId)
    const record = store.get(session.bot.sid)
    if (record.subscribers.includes(userId)) return h.text('你已经订阅点赞了哦~')

    store.patch(session.bot.sid, { subscribers: [...record.subscribers, userId] })
    await store.save()
    return h.text('订阅成功！我将每天自动为你点赞')
  })

  ctx.command('取消订阅点赞', '取消每日自动点赞').action(async ({ session }) => {
    if (!ntqqOf(session.bot)) return h.text(NTQQ_ONLY)
    if (!config.subscribe) return h.text('订阅点赞功能已在 WebUI 关闭')
    if (!session.userId) return

    const userId = String(session.userId)
    const record = store.get(session.bot.sid)
    if (!record.subscribers.includes(userId)) return h.text('你还没有订阅点赞哦~')

    store.patch(session.bot.sid, { subscribers: record.subscribers.filter((id) => id !== userId) })
    await store.save()
    return h.text('已取消订阅！我将不再自动给你点赞')
  })

  ctx.command('订阅点赞列表', '查看已订阅点赞的用户').action(async ({ session }) => {
    if (!ntqqOf(session.bot)) return h.text(NTQQ_ONLY)
    if (!config.subscribeList) return h.text('订阅点赞列表功能已在 WebUI 关闭')

    const record = store.get(session.bot.sid)
    if (!record.subscribers.length) return h.text('当前没有订阅点赞的用户哦~')
    return h.text(`当前订阅点赞的用户ID列表：\n${record.subscribers.join('\n')}`)
  })

  ctx
    .command('谁赞了bot', '查看谁赞了机器人', { authority: 'admin' })
    .alias('谁赞了你')
    .action(async ({ session }) => {
      const nt = ntqqOf(session.bot)
      if (!nt) return h.text(NTQQ_ONLY)
      if (!config.whoLikedBot) return h.text('谁赞了bot 功能已在 WebUI 关闭')

      try {
        const data = await nt.getProfileLike()
        const infos = data?.favoriteInfo?.userInfos ?? []
        const lines = infos
          .filter((user) => user?.nick && Number(user.count) > 0)
          .map((user) => `【${user.nick}】赞了我${user.count}次`)
        return h.text(lines.length ? lines.join('\n') : '暂无有效的点赞信息')
      } catch (error) {
        return h.text(`获取点赞记录失败：${error instanceof Error ? error.message : String(error)}`)
      }
    })
}
