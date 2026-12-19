import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

const FILE_NAME = 'state.json'

/**
 * 订阅与每日自动点赞状态，存放在插件数据目录，避免写回 plugins.json。
 * 结构：{ bots: { 'ntqq:<QQ号>': { subscribers: string[], lastDate: 'YYYY-MM-DD' } } }
 */
export class ZanwoStore {
  constructor(dir) {
    this.dir = dir
    this.file = path.join(dir, FILE_NAME)
    this.state = { bots: {} }
    this.queue = Promise.resolve()
  }

  async load() {
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8'))
      if (parsed && typeof parsed === 'object' && parsed.bots && typeof parsed.bots === 'object') {
        this.state = parsed
      }
    } catch {
      // 首次运行时文件不存在，保持空状态
    }
  }

  get(sid) {
    const record = this.state.bots[sid]
    return {
      subscribers: Array.isArray(record?.subscribers) ? record.subscribers.map(String) : [],
      lastDate: typeof record?.lastDate === 'string' ? record.lastDate : '',
      likes: record?.likes && typeof record.likes === 'object' ? record.likes : {},
      bans: Array.isArray(record?.bans) ? record.bans.map(String) : [],
    }
  }

  patch(sid, patch) {
    this.state.bots[sid] = { ...this.get(sid), ...patch }
  }

  save() {
    const payload = JSON.stringify(this.state, null, 2)
    this.queue = this.queue
      .then(async () => {
        await mkdir(this.dir, { recursive: true })
        const temp = `${this.file}.tmp`
        await writeFile(temp, payload, 'utf8')
        await rename(temp, this.file)
      })
      .catch(() => {})
    return this.queue
  }
}
