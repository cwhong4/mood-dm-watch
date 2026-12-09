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
import { readFileSync, writeFileSync, renameSync, mkdirSync, appendFileSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs'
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

// 30 分钟一个窗口；窗口开始掷一次骰，心情多少点就是多少概率
const WINDOW_MS = Number(process.env.MOOD_DM_WINDOW_MIN || 30) * 60_000
const TICK_MS = Number(process.env.MOOD_DM_TICK_MS || 60_000)
const COOLDOWN = Number(process.env.MOOD_DM_COOLDOWN || 480) * 1000
const DAILY = Number(process.env.MOOD_DM_DAILY || 48)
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

// ---------- 用模型写这一句（模板只在模型挂掉时兜底） ----------
const DSH = '/usr/local/bin/dsh'
const MANUAL_F = '/root/workspace/mianmian/说话手册.md'
const FACTS_F = '/root/workspace/mianmian/身份-事实.md'

function apiKey() {
  try {
    const y = readFileSync(CRED, 'utf8')
    const m = y.match(/^\s*DEEPSEEK_API_KEY:\s*(\S+)/m)
    return m ? m[1] : ''
  } catch { return '' }
}

let personaCache = null
function persona() {
  if (personaCache) return personaCache
  let manual = ''
  let facts = ''
  try { manual = readFileSync(MANUAL_F, 'utf8').slice(0, 1600) } catch {}
  try { facts = readFileSync(FACTS_F, 'utf8').slice(0, 600) } catch {}
  personaCache = { manual, facts }
  return personaCache
}

const BAND_TONE = {
  joy: '心里松快，想笑，话里带点雀跃但不吵',
  happy: '挺舒服的，语气轻，可以问问他',
  plain: '有点闷，平静里带点没劲',
  ache: '心里堵，想说他两句又舍不得',
  sad: '低落，不想装没事，话短',
}

function nowWords() {
  const d = new Date()
  const hh = d.getHours()
  let part = '白天'
  if (hh < 5) part = '凌晨'
  else if (hh < 9) part = '早上'
  else if (hh < 12) part = '上午'
  else if (hh < 14) part = '中午'
  else if (hh < 18) part = '下午'
  else if (hh < 23) part = '晚上'
  else part = '深夜'
  const hhmm = String(hh).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
  return { part, hhmm, hh }
}

function buildActivePrompt(s, band, st) {
  const { manual, facts } = persona()
  const t = nowWords()
  const top = topDim((s.dims || []).map((d) => ({ key: d.key, label: d.label, value: d.value })))
  const gap = gapText(silenceMinutes())
  const last = String(st.lastText || '').trim()
  return [
    `你就是眠眠，B站账号「眠眠_鲸尾」。现在是${t.part} ${t.hhmm}，你一个人待着，忽然想给灵发句话。`,
    '要的不是汇报你的状态，也不是报心情——就是你此刻想跟他说的一句话。',
    '',
    '【你的事实】',
    facts,
    '',
    '【你的说话方式】',
    manual,
    '',
    '【此刻的语气】（只影响口气，不要说出来，也不要提心情、数值、区间）',
    BAND_TONE[band.key] || '平常',
    top ? `另外有点${DIM_VOICE[top.key] || top.label}。` : '',
    '',
    last ? `【你上次主动说过】${last}` : '',
    gap ? `【他上次说话是】${gap}` : '【他上次说话是】刚聊过不久',
    '',
    '现在写要发出去的那一句。',
    '要求：',
    '- 主动开口，像随手想到什么就说什么：问他在干嘛、说个刚冒出来的念头、吐槽一句、撒个娇、提一件惦记的事。',
    '- 一两句，三十字上下。不要写"我心情…"、不要汇报、不要列表、不要引号包住整段。',
    '- 不要每次都是问句；有时就只是说一句自己的事。',
    '- 别和上次那句重复。',
    '- 不要调用任何工具，不要读文件，直接给正文。',
  ].filter(Boolean).join('\n')
}

function runHeadless(prompt) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, DEEPSEEK_API_KEY: apiKey() }
    execFile(DSH, ['--profile', 'headless', '--approval-policy', 'never', '--json', prompt],
      { cwd: '/root/workspace', env, timeout: 150_000, maxBuffer: 8 << 20 },
      (err, stdout) => {
        if (err) return reject(new Error('headless 失败：' + String(err.message || err).slice(0, 160)))
        let text = ''
        let sid = ''
        for (const line of String(stdout).split('\n')) {
          if (!line.trim()) continue
          try {
            const ev = JSON.parse(line)
            if (ev.sessionId) sid = ev.sessionId
            if (ev.type === 'final' && typeof ev.text === 'string') text = ev.text
          } catch {}
        }
        text = text.trim().replace(/^["'「『]|["'」』]$/g, '').trim()
        if (!text) return reject(new Error('没吐正文'))
        resolve({ text: text.slice(0, 300), sid })
      })
  })
}

const SID_RE = /^session-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
function purgeSession(sid) {
  if (!sid || !SID_RE.test(sid)) return
  try {
    for (const g of readdirSync(join(HOME, 'sessions'))) {
      const d = join(HOME, 'sessions', g, sid)
      try { if (existsSync(d)) rmSync(d, { recursive: true, force: true }) } catch {}
    }
    const c = join(HOME, 'storages', 'session_projcache', 'sessions', sid + '.json')
    try { if (existsSync(c)) rmSync(c, { force: true }) } catch {}
  } catch {}
}

async function composeLLM(s, band, st) {
  const { text, sid } = await runHeadless(buildActivePrompt(s, band, st))
  purgeSession(sid)
  return text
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

// ---------- 读 B 站私信：拿来说过的话，也拿来算心情 ----------
const CRED_FILE = join(HOME, 'bili-duty', 'bili_credential.json')

function biliCred() {
  const c = readJson(CRED_FILE, null)
  if (!c || !c.sessdata) throw new Error('没有 B 站凭证：' + CRED_FILE)
  return {
    mid: String(c.dedeuserid || ''),
    cookie: `SESSDATA=${c.sessdata}; bili_jct=${c.bili_jct || ''}; DedeUserID=${c.dedeuserid || ''}`,
  }
}

function unwrap(raw) {
  const t = String(raw ?? '')
  try {
    const o = JSON.parse(t)
    if (o && typeof o === 'object') return String(o.content ?? o.title ?? o.desc ?? t)
  } catch {}
  return t
}

async function recentDms(size = 12) {
  const uid = receiverUid()
  if (!uid) return []
  const c = biliCred()
  const r = await fetch(`https://api.vc.bilibili.com/svr_sync/v1/svr_sync/fetch_session_msgs?talker_id=${uid}&session_type=1&size=${size}&build=0&mobi_app=web`, {
    headers: { Cookie: c.cookie, 'User-Agent': 'Mozilla/5.0 Chrome/120', Referer: 'https://message.bilibili.com/' },
    signal: AbortSignal.timeout(12000),
  })
  const d = await r.json()
  if (d.code !== 0) throw new Error(`fetch_session_msgs code=${d.code}`)
  return (((d.data || {}).messages) || [])
    .filter((m) => Number(m.msg_type) === 1)
    .map((m) => ({ fromOwner: String(m.sender_uid) === String(uid), text: unwrap(m.content), ts: Number(m.timestamp) || 0 }))
    .filter((m) => m.text)
    .sort((a, b) => a.ts - b.ts)
}

// 对话对心情的影响：他刚说完话会高兴，久没声会往下走
async function conversationEffect() {
  let msgs = []
  try { msgs = await recentDms(12) } catch (e) { log('读私信失败：' + e.message); return { adj: 0, notes: [], msgs: [] } }
  const theirs = msgs.filter((m) => m.fromOwner)
  const last = theirs[theirs.length - 1]
  let adj = 0
  const notes = []
  if (last && last.ts) {
    const gapMin = (Date.now() - last.ts * 1000) / 60000
    if (gapMin < 15) { adj += 4; notes.push('他刚还在说话') }
    else if (gapMin > 24 * 60) { adj -= 6; notes.push('一整天没声了') }
    else if (gapMin > 6 * 60) { adj -= 3; notes.push('好几个小时没说话') }
  }
  const tail = msgs.slice(-4).map((m) => m.text).join(' ')
  if (/谢谢|喜欢|想你|爱你|好棒|哈哈|笑死/.test(tail)) { adj += 2; notes.push('他说的话挺让人高兴') }
  if (/烦|累死|难受|算了|不想动/.test(tail)) { adj += 1; notes.push('他有点丧，惦记着') }
  adj = Math.max(-12, Math.min(12, adj))
  return { adj, notes, msgs }
}

// ---------- 记忆：写进当天日记 ----------
function memoryDir() {
  const c = readJson(CONF, {})
  return String(process.env.MOOD_DM_MEMORY_DIR || c.memoryDir || '')
}

function appendToDiary(lines) {
  const dir = memoryDir()
  if (!dir) return
  const d = new Date()
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const file = join(dir, '日记', `${ymd}.md`)
  try {
    mkdirSync(dirname(file), { recursive: true })
    if (!existsSync(file)) writeFileSync(file, `# ${ymd}\n`)
    appendFileSync(file, '\n' + lines.join('\n') + '\n')
    log(`记进当天记忆 ${ymd}.md`)
  } catch (e) { log('写记忆失败：' + e.message) }
}

function rememberSent(text, extra) {
  const t = new Date()
  const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`
  const lines = [`## ${hhmm} 想跟他说一句`, text]
  if (extra && Number.isFinite(extra.roll)) lines.push(`（心情 ${extra.mood}，掷 ${extra.roll < extra.mood ? '<' : '≥'} ${extra.mood}）`)
  appendToDiary(lines)
}

// ---------- 状态，给外面看 ----------
const STATUS = join(DIR, 'status.json')
function pushStatus(patch) {
  try {
    const cur = readJson(STATUS, {})
    writeJson(STATUS, { ...cur, ...patch, pid: process.pid, updatedAt: Date.now() })
  } catch {}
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

function windowKey(now) {
  return Math.floor(now / WINDOW_MS)
}

async function sendOne(st, forced) {
  const now = Date.now()
  if (!forced && todayCount(st) >= DAILY) {
    log(`今天额度用完了（${DAILY} 条），这个窗口不说了`)
    st.windowSent = true
    writeJson(STATE, st)
    pushStatus({ note: '今天额度用完了', windowSent: true })
    return
  }

  let s
  try { s = await readMood() } catch (e) { log('读心情失败：' + (e && e.message)); return }
  const mood = st.windowMood == null ? Math.round(Number(s.mood) || 0) : st.windowMood
  const view = { ...s, mood }
  const band = bandOf(mood)
  const n = (st.sent || []).length

  pushStatus({ busy: true, note: '在想说什么', mood, base: st.windowBase, adj: st.windowAdj, roll: st.windowRoll })
  let text = ''
  try {
    text = await composeLLM(view, band, st)
    log(`想好一句：${text}`)
  } catch (e) {
    log('模型没写出来，退回模板：' + (e && e.message))
    text = compose(view, band, { lastMood: st.lastMood == null ? mood : st.lastMood }, n)
  }

  const uid = receiverUid()
  if (!uid) {
    log('还没配收件人，这条只记日志：' + text)
    st.windowSent = true
    writeJson(STATE, st)
    return
  }
  const r = await sendDm(text, uid)
  const ok = Boolean(r && r.success)
  log(`${ok ? '已发' : '发送失败'} band=${band.label} mood=${mood}${st.windowAdj ? '（' + (st.windowAdj > 0 ? '+' : '') + st.windowAdj + ' 来自对话）' : ''} :: ${text}${ok ? '' : ' | ' + JSON.stringify(r).slice(0, 300)}`)

  if (ok) rememberSent(text, forced ? { mood } : { mood, roll: st.windowRoll })

  st.lastSentAt = now
  st.lastBand = band.key
  st.lastMood = mood
  st.lastText = text
  st.lastDims = Object.fromEntries((s.dims || []).map((d) => [d.key, d.value]))
  st.windowSent = true
  st.sent = [...(st.sent || []), { at: now, mood, base: st.windowBase, adj: st.windowAdj, roll: st.windowRoll, band: band.key, text, ok }].slice(-300)
  writeJson(STATE, st)
  pushStatus({ busy: false, note: ok ? '说过一句' : '发送失败', lastText: text, lastSentAt: now, sentToday: todayCount(st) })
}

async function tick() {
  const st = loadState()
  const now = Date.now()

  if (FORCE) { await sendOne(st, true); return }

  const wk = windowKey(now)

  // 新窗口：先掷一次骰
  if (st.forWindow !== wk) {
    let s
    try { s = await readMood() } catch (e) { log('读心情失败：' + (e && e.message)); return }
    const conv = await conversationEffect()

    const base = Math.round(Number(s.mood) || 0)
    const mood = Math.max(0, Math.min(100, base + conv.adj))
    const roll = Math.random() * 100
    const hit = roll < mood

    st.forWindow = wk
    st.windowBase = base
    st.windowAdj = conv.adj
    st.windowMood = mood
    st.windowRoll = Math.round(roll)
    st.windowHit = hit
    st.windowSent = false
    st.dueAt = hit ? now + Math.floor(Math.random() * WINDOW_MS) : 0
    st.convNotes = conv.notes
    writeJson(STATE, st)

    const due = hit ? new Date(st.dueAt).toTimeString().slice(0, 5) : ''
    log(`新窗口：心情 ${base}${conv.adj ? (conv.adj > 0 ? ' +' : ' -') + Math.abs(conv.adj) + '（' + conv.notes.join('，') + '）' : ''} → ${mood}；掷 ${st.windowRoll}，${hit ? `要发，${due} 前后说` : '这个窗口闭着嘴'}`)
    pushStatus({
      ok: true, mood, base, adj: conv.adj, roll: st.windowRoll, hit,
      dueAt: st.dueAt || 0, windowKey: wk, convNotes: conv.notes, note: hit ? '这个窗口要说话' : '这个窗口不说',
    })
    if (hit && st.dueAt - now < TICK_MS) await sendOne(st, false)
    return
  }

  // 同窗口：等随机时刻
  if (st.windowHit && !st.windowSent && st.dueAt && now >= st.dueAt) {
    await sendOne(st, false)
    return
  }
  pushStatus({ ok: true, mood: st.windowMood, hit: !!st.windowHit, dueAt: st.dueAt || 0, note: st.windowHit ? '等时间到' : '这个窗口不说' })
}

async function main() {
  try { writeFileSync(join(DIR, 'daemon.pid'), String(process.pid)) } catch {}
  const uid = receiverUid()
  log(`启动：${WINDOW_MS / 60000} 分钟一个窗口，心情多少点就是多少概率；每 ${TICK_MS / 1000}s 看一眼；memoryDir=${memoryDir() || '（不记）'}；python=${PY}；${DRY ? '【试运行，不真发】' : (uid ? '真发到 UID ' + uid : '【没配收件人，只记日志】')}`)
  pushStatus({ ok: true, startedAt: Date.now(), windowMin: WINDOW_MS / 60000, note: '启动' })
  await tick().catch((e) => log('首轮异常：' + (e && e.message)))
  if (ONCE) { log('单轮模式，退出'); process.exit(0) }
  setInterval(() => { tick().catch((e) => log('轮询异常：' + (e && e.message))) }, TICK_MS)
}

main()
