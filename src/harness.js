import { Schema, internalOf } from '@luckylillia-dev/plugin-sdk'
import { likeMany } from './like.js'
import { applyCounts, usedToday } from './quota.js'

export const TOOL_NAME = 'like_qq_profile'

const SELF_TARGETS = new Set(['', 'self', 'me', '我', '自己', '我自己'])

const FAIL = (content) => ({ content, isError: true })

/** `<platform>:<selfId>/<channelId>`（可能带 `#u:` 后缀），取出 bot sid */
function sidOfChat(chat) {
  const base = String(chat ?? '').split('#u:')[0]
  const slash = base.indexOf('/')
  return slash < 0 ? base : base.slice(0, slash)
}

/** 工具只能在已登录的 NTQQ 账号上工作 */
function ntqqOfChat(ctx, chat) {
  const sid = sidOfChat(chat)
  const bot = sid ? ctx.bots.get(sid) : undefined
  if (!bot || bot.platform !== 'ntqq' || bot.status !== 1) return null
  const nt = internalOf(bot, 'ntqq')
  if (!nt || typeof nt.sendLike !== 'function') return null
  return { bot, nt }
}

function bannedIn(config, record, id) {
  if (!id) return false
  const list = new Set([...(config.banList ?? []).map(String), ...(record?.bans ?? []).map(String)])
  return list.has(String(id))
}

function resolveTarget(raw, config, session) {
  const value = String(raw ?? 'self').trim()
  const normalized = value.toLowerCase()
  if (SELF_TARGETS.has(normalized) || SELF_TARGETS.has(value)) {
    if (!config.toolAllowSelf) return { error: '插件设置不允许通过 Harness 给发言人自己点赞（「Harness 工具：允许赞自己」已关闭）' }
    if (!session?.userId) return { error: '拿不到当前发言人，无法点赞' }
    return { id: String(session.userId) }
  }
  if (/^\d{5,12}$/.test(value)) {
    if (!config.toolAllowQq) return { error: '插件设置不允许通过 Harness 给指定 QQ 号点赞（「Harness 工具：允许赞指定 QQ」已关闭）' }
    return { id: value }
  }
  return { error: '只能给当前发言人（self / 我）或明确的 QQ 号点赞' }
}

/**
 * 向 Harness 注册 `like_qq_profile` 工具。Harness 未安装时不注册也不报错，
 * 由上层把「Harness 模式」回退为插件自己点赞。
 */
export function registerHarnessTool(ctx, getConfig, isReady, cooldown, store) {
  ctx.inject(['tools'], (scope) => {
    const tools = scope.get('tools')
    if (!tools || typeof tools.register !== 'function') return

    const config = getConfig()
    if (!config.harnessTool) {
      isReady.value = false
      return
    }

    const existing = typeof tools.list === 'function' ? tools.list() : []
    if (existing.some((tool) => tool?.name === TOOL_NAME)) {
      ctx.logger('zanwo').warn(`Harness 中已存在工具 ${TOOL_NAME}，跳过注册`)
      return
    }

    scope.effect(() => {
      const dispose = tools.register({
        name: TOOL_NAME,
        description: '给 QQ 名片点赞（每人每天上限约 50 个）。target 填 self / 我 表示当前发言人，或直接填 QQ 号；times 可以自由指定本次想点多少个，实际受该用户今日剩余额度限制。不确定是否该点赞时可以不调用。仅在机器人是 NTQQ 账号时可用，受插件设置的频率与封禁限制。',
        parameters: Schema.object({
          target: Schema.string().default('self').description('点赞目标：self / 我 表示当前发言人，或直接的 QQ 号'),
          times: Schema.natural().min(1).max(50).description('本次想点多少个赞，可自由指定；省略则用「每次点赞个数」，实际不会超过今日剩余额度'),
        }),
        readonly: false,
        // 固定按 ask 注册，是否真正需要主人确认由 needsApproval 在调用时读取最新配置决定，
        // 避免配置热更新后策略停留在注册时的快照。
        policy: 'ask',
        needsApproval() {
          return getConfig().toolPolicy === 'ask'
        },
        timeout: 60_000,
        async execute({ target, times }, call) {
          const cfg = getConfig()
          const resolved = resolveTarget(target, cfg, call.session)
          if (resolved.error) return FAIL(resolved.error)

          const account = ntqqOfChat(ctx, call.session?.chat)
          if (!account) return FAIL('当前会话不是已登录的 NTQQ 账号，无法点赞（需要 NTQQ 协议插件已安装并登录）')

          const record = store.get(account.bot.sid)
          if (bannedIn(cfg, record, call.session?.userId)) return FAIL('你已被管理员禁止使用点赞功能')
          if (bannedIn(cfg, record, resolved.id)) return FAIL('该用户已被管理员禁止点赞')

          const key = `${account.bot.sid}:${call.session?.userId ?? call.session?.channelId}`
          const wait = cooldown.remaining(key, cfg.cooldownSeconds)
          if (wait > 0) return FAIL(`点赞冷却中，请 ${Math.ceil(wait / 1000)} 秒后再试`)
          cooldown.touch(key)

          const used = usedToday(record, resolved.id)
          const remaining = Math.max(0, cfg.maxLikes - used)
          if (remaining <= 0) return FAIL(`该用户今天的点赞已达上限（${cfg.maxLikes} 个）`)

          const want = Number.isFinite(times)
            ? Math.min(remaining, Math.max(1, Math.floor(times)))
            : Math.min(remaining, cfg.onceLimit)

          call.progress?.(`正在给 ${resolved.id} 点赞 ${want} 个…`)

          const results = await likeMany(account.nt, [resolved.id], { ...cfg, onceLimit: want }, new Map([[resolved.id, used]]))
          if (applyCounts(store, account.bot.sid, results)) await store.save()

          const content = results.map((item) => item.reply).join('\n') || `已给 ${resolved.id} 点赞`
          const left = Math.max(0, cfg.maxLikes - (results[0]?.used ?? used))
          return { content: `${content}（今日剩余 ${left} 个）`, details: { target: resolved.id, total: results[0]?.total ?? 0, left } }
        },
      })
      isReady.value = true
      return () => {
        isReady.value = false
        dispose()
      }
    })
  })
}
