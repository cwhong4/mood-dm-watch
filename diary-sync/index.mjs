// 引擎启动时拉起 daemon：把「记忆对话」（标题被改成日期的会话）同步成鱼的心情绑定的会话。
// 规则在 daemon.mjs 里；本文件只负责托管进程生命周期。
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

export const name = 'mood-diary-sync'

const here = dirname(fileURLToPath(import.meta.url))
const daemon = join(here, 'daemon.mjs')
const root = process.env.DSH_HOME || join(homedir(), '.dsh')
const pidFile = join(root, 'feiyu-mood/sync.pid')

function alive(pid) {
  try { process.kill(pid, 0); return true } catch { return false }
}

export function apply(ctx) {
  let child = null
  const start = () => {
    try {
      if (existsSync(pidFile)) {
        const pid = Number(readFileSync(pidFile, 'utf8').trim())
        if (pid && pid !== process.pid && alive(pid)) return
      }
    } catch {}
    try {
      mkdirSync(join(root, 'feiyu-mood'), { recursive: true })
      child = spawn(process.execPath, [daemon], { stdio: 'ignore', detached: false })
      child.on('exit', () => { child = null })
      writeFileSync(pidFile, String(child.pid))
    } catch (e) {
      ctx.logger?.warn?.('mood-diary-sync: 启动失败', e?.message ?? e)
    }
  }
  start()
  ctx.on('dispose', () => {
    try { if (child) child.kill() } catch {}
    try { writeFileSync(pidFile, '') } catch {}
  })
}
