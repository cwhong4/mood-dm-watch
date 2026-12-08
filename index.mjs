// 引擎托管：启动 mood-dm-watch 的 daemon（心情看守 → B 站私信）
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

export const name = 'mood-dm-watch'

const here = dirname(fileURLToPath(import.meta.url))
const daemon = join(here, 'daemon.mjs')
const root = process.env.DSH_HOME || join(homedir(), '.dsh')
const pidFile = join(root, 'mood-dm/daemon.pid')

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
      mkdirSync(join(root, 'mood-dm'), { recursive: true })
      child = spawn(process.execPath, [daemon], { stdio: 'ignore', detached: false, env: process.env })
      child.on('exit', () => { child = null })
      writeFileSync(pidFile, String(child.pid))
    } catch (e) {
      ctx.logger?.warn?.('mood-dm-watch: 启动失败', e?.message ?? e)
    }
  }
  start()
  ctx.on('dispose', () => {
    try { if (child) child.kill() } catch {}
    try { writeFileSync(pidFile, '') } catch {}
  })
}
