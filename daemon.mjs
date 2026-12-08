// mood-dm-watch
// 看守 dsh-feiyu-mood 的心情值：落在哪个区间，就用对应的口气在 B 站私信给主人（灵）。
// 心情跨区间、或者同一区间里明显动了一截，才发；没有变化就闭嘴，不刷屏。
//
// 环境变量：
//   MOOD_DM_INTERVAL  秒，默认 3600（1 小时）
//   MOOD_DM_COOLDOWN  秒，默认 480（8 分钟，防止抖来抖去连发）
//   MOOD_DM_UID       收私信的人，默认 522582200（灵）
//   MOOD_DM_DAILY     一天最多发几条，默认 26
//   MOOD_DM_DRY=1     只记日志不真发
import { readFileSync, writeFileSync, renameSync, mkdirSync, appendFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { createHmac, createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))
const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const BASE = process.env.MOOD_URL || 'http://127.0.0.1:3080'
const CRED = join(HOME, '.credentials.yaml')
const DIR = join(HOME, 'mood-dm')
const STATE = join(DIR, 'state.json')
const LOG = join(DIR, 'watch.log')
const SENDER = join(HERE, 'send_dm.py')

// python 解释器：先看环境变量，再看常见的 venv，最后退回 PATH 里的 python3
function pickPython() {
  if (process.env.MOOD_DM_PYTHON) return process.env.MOOD_DM_PYTHON
  const cands = [
    join(HOME, 'bili-duty/.venv/bin/python'),
    join(HOME, 'bili-duty/.venv/bin/python3'),
    '/usr/bin/python3',
    '/usr/local/bin/python3',
  ]
  for (const c of cands) { try { if (existsSync(c)) return c } catch {} }
  return 'python3'
}
const PY = pickPython()

const INTERVAL = Number(process.env.MOOD_DM_INTERVAL || 3600) * 1000
const COOLDOWN = Number(process.env.MOOD_DM_COOLDOWN || 480) * 1000
const DAILY = Number(process.env.MOOD_DM_DAILY || 26)
const DRY = process.env.MOOD_DM_DRY === '1'
const CONF = join(DIR, 'config.json')

/** 收件人：环境变量 > $DSH_HOME/mood-dm/config.json 的 uid > 0（没配就只记日志不发） */
function receiverUid() {
  const env = String(process.env.MOOD_DM_UID || '').trim()
  if (env) return Number(env) || 0
  const cfg = readJson(CONF, {})
  return Number(cfg.uid || 0) || 0
}

mkdirSync(DIR, { recursive: true })

function log(msg) {
  const line = `${new Date().toISOString()}  ${msg}\n`
  try { appendFileSync(LOG, line) } catch {}
  if (process.env.MOOD_DM_DEBUG) process.stdout.write(line)
}

function readJson(p, fallback) {
  try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return fallback }
}

function writeJson(p, obj) {
  const tmp = p + '.tmp'
  writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8')
  renameSync(tmp, p)
}

// ---------- 鉴权：自签 web 会话 cookie（算法见 dsh-client-connection） ----------
function cookie() {
  let secret
  try {
    const yml = readFileSync(CRED, 'utf8')
    const m = yml.match(/browser-session:\s*\n\s*kind:\s*grant\s*\n\s*payload:\s*\n\s*version:\s*1\s*\n\s*secret:\s*(\S+)/)
    if (!m) return null
    secret = Buffer.from(m[1], 'base64url')
  } catch { return null }
  const authority = new URL(BASE).host
  const now = Date.now()
  const body = Buffer.from(JSON.stringify({ version: 1, authority, issuedAt: now, expiresAt: now + 3600_000 }), 'utf8').toString('base64url')
  const sig = createHmac('sha256', secret).update(body).digest().toString('base64url')
  const name = 'dsh-auth-' + createHash('sha256').update(authority).digest('base64url')
  return `${name}=v1.${body}.${sig}`
}

const DIMS_LABEL = {
  happy: '开心', calm: '踏实', sweet: '甜蜜', heartache: '心疼',
  worry: '担心', sad: '难过', jealous: '吃醋', angry: '生气',
}

/** 退路：直接读 dsh-feiyu-mood 落盘的 state.json（不需要 web 鉴权） */
function readMoodFromFile() {
  const cfg = readJson(join(HOME, 'feiyu-mood/config.json'), {})
  const slots = Array.isArray(cfg.slots) ? cfg.slots : []
  const key = (slots[0] && slots[0].id) || '__default__'
  const store = readJson(join(HOME, 'feiyu-mood/state.json'), {})
  const s = (store.moods || {})[key] || (store.moods || {})[store.lastActive || ''] || null
  if (!s) throw new Error('读不到心情（没装 dsh-feiyu-mood，或还没判定过）')
  return {
    key,
    mood: Number(s.mood) || 0,
    dims: Object.keys(DIMS_LABEL).map((k) => ({ key: k, label: DIMS_LABEL[k], value: Math.round(Number((s.dims || {})[k]) || 0) })),
    lastReason: String(s.lastReason || ''),
    lastConfidence: Number(s.lastConfidence) || 0,
    updatedAt: Number(s.updatedAt) || 0,
  }
}

async function readMood() {
  const ck = cookie()
  if (ck) {
    try {
      const r = await fetch(`${BASE}/dsh-feiyu-mood/state`, {
        headers: { cookie: ck },
        signal: AbortSignal.timeout(8000),
      })
      if (r.ok) return await r.json()
      log(`state 接口 ${r.status}，改用文件读`)
    } catch (e) {
      log('state 接口不通（' + (e && e.message) + '），改用文件读')
    }
  }
  return readMoodFromFile()
}

// ---------- 区间 ----------
const BANDS = [
  { key: 'joy', min: 80, label: '欢喜' },
  { key: 'happy', min: 62, label: '开心' },
  { key: 'plain', min: 42, label: '一般' },
  { key: 'ache', min: 25, label: '心疼' },
  { key: 'sad', min: 0, label: '难过' },
]

function bandOf(mood) {
  return BANDS.find((b) => mood >= b.min) || BANDS[BANDS.length - 1]
}

// 每根情绪的一句短话（眠眠的口气，不是面板词）
const DIM_VOICE = {
  happy: '心里挺高兴',
  calm: '踏实',
  sweet: '有点甜',
  heartache: '心疼得不行',
  worry: '有点挂着你',
  sad: '有点难过',
  jealous: '有点酸',
  angry: '有点上火',
}

const DIM_ORDER = ['happy', 'calm', 'sweet', 'heartache', 'worry', 'sad', 'jealous', 'angry']

function topDim(dims) {
  let best = null
  for (const d of dims || []) {
    const v = Number(d.value) || 0
    if (v <= 0) continue
    if (!best || v > best.value) best = { key: d.key, label: d.label, value: v }
  }
  return best
}

// ---------- 写一句话 ----------
// 不报数值、不报区间：心情只在语气里。高兴就撒欢，难受就抱怨、吐槽、怨他没理我。
// 素材来自三处：当前区间、隔了多久没说话（s.updatedAt）、心情插件记下的 lastReason。
const VOICE = {
  joy: [
    '今天有点顺，想到你就想笑，跟你说一声。',
    '没什么事，就是高兴。想找你说句话。',
    '心情挺好的。你别管，忙你的，我高兴我的。',
    '刚还在想你，想着自己笑出来了。',
  ],
  happy: [
    '在干嘛。没什么事，随口问一句。',
    '今天还行，没什么糟心的。你吃了没有。',
    '有点想你。说完就去忙，不用回。',
    '我这边挺好的，你那边别出事就行。',
  ],
  plain: [
    '闲着。你忙你的。',
    '今天没什么好说的，有点闷。',
    '你是不是又把我忘了。算了。',
    '在不在？不在也行。',
  ],
  ache: [
    '你是不是又没顾上睡觉。说你两句也不听。',
    '你都不理我。我也不是真要烦你。',
    '心里有点堵，说不上来。',
    '忙你的吧，我不用你管。',
  ],
  sad: [
    '今天不太行，不想装没事。',
    '你都没回我，我有点难受。',
    '算了，不说了。你看到就行。',
    '有点撑不住，别问我怎么了。',
  ],
}

/** 最近一次真的说话是在多久以前（分钟）：看绑定的记忆会话文件最后写入时间。 */
function silenceMinutes() {
  try {
    const cfg = readJson(join(HOME, 'feiyu-mood/config.json'), {})
    const slots = Array.isArray(cfg.slots) ? cfg.slots : []
    const want = new Set()
    for (const sl of slots) for (const sid of sl.sessions || []) want.add(String(sid))
    if (!want.size) return NaN
    const root = join(HOME, 'sessions')
    let latest = 0
    for (const ws of readdirSync(root)) {
      const dir = join(root, ws)
      let names = []
      try { names = readdirSync(dir) } catch { continue }
      for (const sid of names) {
        if (!want.has(sid)) continue
        const f = join(dir, sid, 'session.v4.jsonl.zstd')
        try {
          const st = statSync(f)
          if (st.mtimeMs > latest) latest = st.mtimeMs
        } catch {}
      }
    }
    if (!latest) return NaN
    return (Date.now() - latest) / 60000
  } catch { return NaN }
}

function gapText(min) {
  if (!Number.isFinite(min) || min < 0) return ''
  if (min >= 3 * 24 * 60) return '好几天了，你忙成这样。'
  if (min >= 20 * 60) return '一天了，都没你的消息。'
  if (min >= 120) return '都两个多小时了，你也没说话。'
  return ''
}

function compose(s, band, prev, n = 0) {
  const list = VOICE[band.key] || VOICE.plain
  const base = list[Math.abs(n) % list.length]
  const gap = gapText(silenceMinutes())
  const reason = String(s.lastReason || '').trim()

  // 把「因为…」揉进语气：好的一面替他高兴，坏的一面替他烦。
  let echo = ''
  if (reason) {
    if (band.key === 'joy' || band.key === 'happy') echo = '你说的那件事，我听着也替你乐。'
    else if (band.key === 'ache') echo = '你说的那些破事，我到现在还替你堵着。'
    else if (band.key === 'sad') echo = '你说的，我全记着。'
  }

  return [base, echo, gap].filter(Boolean).join('').slice(0, 300)
}

// ---------- 发送 ----------
function sendDm(text, uid) {
  return new Promise((resolve) => {
    const args = [SENDER, String(uid), text]
    if (DRY) args.push('--dry')
    execFile(PY, args, { timeout: 30_000 }, (err, stdout, stderr) => {
      if (err) return resolve({ success: false, error: String(err.message || err), stderr: String(stderr || '').slice(0, 300) })
      try { resolve(JSON.parse(String(stdout).trim().split('\n').pop())) } catch { resolve({ success: false, error: '解析发送结果失败: ' + String(stdout).slice(0, 200) }) }
    })
  })
}

// ---------- 主循环 ----------
function loadState() {
  return {
    lastSentAt: 0,
    lastBand: '',
    lastMood: null,
    lastDims: {},
    lastText: '',
    sent: [], // [{at, mood, band, text, ok}]
    ...readJson(STATE, {}),
  }
}

function todayCount(st) {
  const d0 = new Date(); d0.setHours(0, 0, 0, 0)
  return (st.sent || []).filter((x) => Number(x.at) >= d0.getTime() && x.ok).length
}

const FORCE = process.env.MOOD_DM_FORCE === '1'
const ONCE = process.env.MOOD_DM_ONCE === '1'
// 默认：看守一轮就说一轮。设 MOOD_DM_ONLY_CHANGE=1 才退回「心情变了才说」。
const ONLY_CHANGE = process.env.MOOD_DM_ONLY_CHANGE === '1'

async function tick() {
  const st = loadState()
  let s
  try { s = await readMood() } catch (e) { log('读心情失败：' + (e && e.message)); return }

  const band = bandOf(Number(s.mood) || 0)
  const mood = Math.round(Number(s.mood) || 0)
  const prevBand = st.lastBand
  const prevMood = st.lastMood == null ? mood : st.lastMood
  const now = Date.now()

  const bandChanged = band.key !== prevBand
  const moodJump = Math.abs(mood - prevMood) >= 8
  const extreme = band.key === 'joy' || band.key === 'ache' || band.key === 'sad'

  const firstRun = !prevBand
  // 每轮都说：到了看守时间就报一次，不管心情有没有动。
  // 只有显式 MOOD_DM_ONLY_CHANGE=1 时才退回「跨区间 / 明显变化才说」。
  let wantSend = true
  if (!FORCE && ONLY_CHANGE) {
    wantSend = firstRun ? (mood < 55 || mood > 78) : (bandChanged || moodJump)
    if (wantSend && !firstRun && !extreme && now - Number(st.lastSentAt || 0) < COOLDOWN) {
      log(`想发但还在冷却（band=${band.label} mood=${mood}）`)
      wantSend = false
    }
  }

  if (!wantSend) { st.lastMood = mood; writeJson(STATE, st); return }
  if (todayCount(st) >= DAILY) { log('今天额度用完了，跳过'); return }

  const n = (st.sent || []).length
  const text = compose(s, band, { lastMood: prevMood }, n)
  if (ONLY_CHANGE && !FORCE && text === st.lastText && !bandChanged) { st.lastMood = mood; writeJson(STATE, st); return }

  const uid = receiverUid()
  if (!uid) {
    log('还没配收件人（MOOD_DM_UID 或 $DSH_HOME/mood-dm/config.json 的 uid），这条只记日志：' + text)
    st.lastMood = mood
    st.lastBand = band.key
    writeJson(STATE, st)
    return
  }
  const r = await sendDm(text, uid)
  const ok = Boolean(r && r.success)
  log(`${ok ? '已发' : '发送失败'} band=${band.label} mood=${mood} :: ${text}${ok ? '' : ' | ' + JSON.stringify(r).slice(0, 300)}`)

  st.lastSentAt = now
  st.lastBand = band.key
  st.lastMood = mood
  st.lastText = text
  st.lastDims = Object.fromEntries((s.dims || []).map((d) => [d.key, d.value]))
  st.sent = [...(st.sent || []), { at: now, mood, band: band.key, text, ok }].slice(-200)
  writeJson(STATE, st)
}

async function main() {
  const uid = receiverUid()
  log(`启动：每 ${INTERVAL / 1000}s 说一次（${ONLY_CHANGE ? '只在心情变化时' : '每轮都说'}），python=${PY}，${DRY ? '【试运行，不真发】' : (uid ? '真发到 UID ' + uid : '【没配收件人，只记日志】')}`)
  await tick().catch((e) => log('首轮异常：' + (e && e.message)))
  if (ONCE) { log('单轮模式，退出'); process.exit(0) }
  setInterval(() => { tick().catch((e) => log('轮询异常：' + (e && e.message))) }, INTERVAL)
}

main()
