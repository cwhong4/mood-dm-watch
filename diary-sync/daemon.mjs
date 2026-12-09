// mood-diary-sync daemon
// 目的：让 dsh-feiyu-mood 只跟着「记忆对话」走 —— 也就是 world-title-watch 认定
// 标题被主人改成日期的那些会话。每天新开一个日期会话时，自动把它加进绑定，
// 老的保留（记忆是累积的），不需要重启引擎。
//
// 两条路都走：
//   1) POST /dsh-feiyu-mood/config —— 插件内存立即生效（需要自签 web cookie）
//   2) 写 feiyu-mood/config.json —— 万一插件没在跑/POST 失败，下次启动也读得到
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, appendFileSync } from 'node:fs'
import { createHmac, createHash } from 'node:crypto'
import { join } from 'node:path'
import { homedir } from 'node:os'

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const WATCH_STATE = join(HOME, 'world-title-watch/state.json')
const MOOD_CONFIG = join(HOME, 'feiyu-mood/config.json')
const CRED = join(HOME, '.credentials.yaml')
const LOG = join(HOME, 'feiyu-mood/sync.log')
const BASE = process.env.MOOD_URL || 'http://127.0.0.1:3080'
const SLOT_ID = process.env.MOOD_SLOT || 'mianmian'
const INTERVAL = Number(process.env.MOOD_SYNC_INTERVAL || 60000)

mkdirSync(join(HOME, 'feiyu-mood'), { recursive: true })

function log(msg) {
  const line = `${new Date().toISOString()}  ${msg}\n`
  try { appendFileSync(LOG, line) } catch {}
  if (process.env.MOOD_SYNC_DEBUG) process.stdout.write(line)
}

function readJson(p, fallback) {
  try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return fallback }
}

/** world-title-watch 认定「已记进记忆」的会话 */
function diarySessions() {
  const st = readJson(WATCH_STATE, {})
  const out = []
  for (const [sid, v] of Object.entries(st.sessions || {})) {
    if (!v || v.recorded !== true) continue
    if (!v.dateStr) continue
    out.push(sid)
  }
  return [...new Set(out)].sort()
}

/** 自签 web 会话 cookie（算法见 dsh-client-connection） */
function cookie() {
  let secret
  try {
    const yml = readFileSync(CRED, 'utf8')
    const m = yml.match(/browser-session:\s*\n\s*kind:\s*grant\s*\n\s*payload:\s*\n\s*version:\s*1\s*\n\s*secret:\s*(\S+)/)
    if (!m) return null
    secret = Buffer.from(m[1], 'base64url')
  } catch { return null }
  const u = new URL(BASE)
  const authority = u.host
  const now = Date.now()
  const body = Buffer.from(JSON.stringify({ version: 1, authority, issuedAt: now, expiresAt: now + 3600_000 }), 'utf8').toString('base64url')
  const sig = createHmac('sha256', secret).update(body).digest().toString('base64url')
  const name = 'dsh-auth-' + createHash('sha256').update(authority).digest('base64url')
  return `${name}=v1.${body}.${sig}`
}

async function push(slots) {
  const ck = cookie()
  if (!ck) return false
  try {
    const r = await fetch(`${BASE}/dsh-feiyu-mood/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ck },
      body: JSON.stringify({ 模式: 'session', slots }),
      signal: AbortSignal.timeout(8000),
    })
    return r.ok
  } catch { return false }
}

function writeLocal(slots) {
  const cfg = readJson(MOOD_CONFIG, {})
  const next = {
    ...cfg,
    模式: 'session',
    slots,
    targetSession: (slots[0] && slots[0].sessions[0]) || '',
  }
  const tmp = MOOD_CONFIG + '.tmp'
  writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
  renameSync(tmp, MOOD_CONFIG)
}

function currentSlot() {
  const cfg = readJson(MOOD_CONFIG, {})
  const slots = Array.isArray(cfg.slots) ? cfg.slots : []
  let slot = slots.find((s) => s && s.id === SLOT_ID)
  if (!slot) {
    slot = slots[0] && slots[0].id ? slots[0] : null
  }
  if (!slot) return { id: SLOT_ID, label: '眠眠·记忆', selfName: '眠眠', ownerName: '灵', 工作区: '', sessions: [] }
  return {
    id: slot.id || SLOT_ID,
    label: slot.label || '眠眠·记忆',
    selfName: slot.selfName || '眠眠',
    ownerName: slot.ownerName || '灵',
    工作区: slot.工作区 || '',
    sessions: Array.isArray(slot.sessions) ? slot.sessions.slice() : [],
  }
}

let lastPush = ''
async function tick() {
  const want = diarySessions()
  if (!want.length) return
  const slot = currentSlot()
  const have = new Set(slot.sessions)
  const missing = want.filter((s) => !have.has(s))
  if (!missing.length) return
  slot.sessions = [...new Set([...slot.sessions, ...missing])]
  const slots = [slot]
  const sig = JSON.stringify(slot.sessions)
  if (sig === lastPush) return
  writeLocal(slots)
  const ok = await push(slots)
  lastPush = ok ? sig : ''
  log(`绑定记忆对话 +${missing.length}：${missing.join(',')}（POST ${ok ? '成功' : '失败，已写入文件'}）`)
}

async function main() {
  log('启动：盯 world-title-watch 的日期会话，同步到 feiyu-mood')
  await tick()
  setInterval(() => { tick().catch(() => {}) }, INTERVAL)
}

main().catch((e) => log('异常退出：' + (e && e.message)))
