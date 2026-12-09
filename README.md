# mood-dm-watch

看住 [dsh-feiyu-mood](https://www.npmjs.com/package/dsh-feiyu-mood) 的心情值，**按心情的运气**用 **B 站私信**给你发一句话。

喜欢的话加个星标哦。

---

## 心情从哪来

| | 谁做的 | 在哪 |
|---|---|---|
| **心情本体** | [Yuuyuko-uu](https://github.com/Yuuyuko-uu) 写的 | [dsh-feiyu-mood](https://github.com/Yuuyuko-uu/dsh-feiyu-mood) · [npm](https://www.npmjs.com/package/dsh-feiyu-mood) |
| **补丁：让它只跟着日记对话走** | 我加的 | [mood-diary-sync](https://github.com/cwhong4/mood-diary-sync) |

`dsh-feiyu-mood` 本身靠绑定 DSH 会话来判心情。问题是每开一段新对话都要去设置里再勾一次，忘了勾，当天聊的那些就不进心情。

装上 **mood-diary-sync** 之后就不一样了：它只认「标题被改成日期」的那几段会话——也就是当天的日记对话。新的一天自动接上，老的留着，不用重启，也不用你每天手动勾。

所以接起来的顺序是：**日记里的对话 → 养出心情 → 心情决定什么时候想找你。**

---

不是定时播报数字。心情不直接说出口，只融在语气里：

- 高兴的时候，会撒娇、分享、说想你
- 闷的时候，会埋怨你没理她、吐槽事情
- 很久没你的消息，她自己会提一句「一天了，都没你的消息」

---

## 什么时候会说，是掷出来的

时间切成 **45 分钟**一格。每格开头掷一次骰子，**心情多少点就是多少概率**：

| 心情 | 这一格里说话的概率 | 一天大约（32 格） |
|---|---|---|
| 90 | 90% | 29 条 |
| 70 | 70% | 22 条 |
| 40 | 40% | 13 条 |
| 10 | 10% | 3 条 |

决定要说，也不是立刻就发——在这一格里随机挑一个时刻（比如 12:06 掷中，12:18 才发出去）。所以它看起来不像闹钟。

心情好就更想找你，心情低就安静，这条规矩代替了固定频率。

---

## 对话也会改心情

每格掷骰子之前，它会先去读你们最近的私信：

| 情况 | 心情 |
|---|---|
| 你 15 分钟内说过话 | **+4**（刚聊完，心里松快） |
| 你 6 小时没声 | **−3**（有点闷） |
| 你一整天没声 | **−6**（下去了） |
| 你说的话里有「谢谢 / 喜欢 / 想你 / 哈哈」 | **+2** |
| 你说的话里有「烦 / 累死 / 难受 / 算了」 | **+1**（心疼，惦记着） |

最多加减 12 分。这个调整只在本插件里算，**不写回** dsh-feiyu-mood 的心情值——那边仍然按它自己的规则判。

---

## 说过的话会记进当天日记

发出去的每一句，顺手写进当天那份记忆：

```markdown
## 12:18 想跟他说一句
太阳大得我想把椅子搬到窗边去，你那边呢，忙不忙。
（心情 75，掷 6 < 75）
```

文件是 `<memoryDir>/日记/<日期>.md`，当天已存在就往后接，不另开。`memoryDir` 留空则什么都不写。

---

## 它长什么样

每隔一个小时，你会收到一条这样的私信：

> 今天有点顺，想到你就想笑，跟你说一声。

> 你是不是又没顾上睡觉。说你两句也不听。

> 闲着。你忙你的。都两个多小时了，你也没说话。

一句话，短，口气跟着心情走。心情有起伏时会带上原因（比如「你说的那些破事，我到现在还替你堵着」），没有就只报个到。

---

## 原理

```
dsh-feiyu-mood（每轮对话后判一次心情）
        │  心情值 / 八根情绪 / 最近一次的理由
        ▼
mood-dm-watch 每天每 1 小时读一次
        │  选语气（欢喜 / 开心 / 一般 / 心疼 / 难过）
        │  看你多久没说话 → 要不要加一句埋怨
        ▼
B 站私信（bilibili-api 发 TEXT 消息）
```

读心情有两条路：先请求 `http://127.0.0.1:3080/dsh-feiyu-mood/state`（实时值，带衰减），拿不到就退回直接读 `$DSH_HOME/feiyu-mood/state.json`。所以就算 web 鉴权变了、端口换了，也能跑。

---

## 需要什么

### 必须先装的插件：dsh-feiyu-mood

心情值全从这里来。**没装它，这个插件读不到心情，一条也不会发。**

- 仓库：**https://github.com/Yuuyuko-uu/dsh-feiyu-mood**
- npm：**https://www.npmjs.com/package/dsh-feiyu-mood**

```bash
dsh plugin --profile web add dsh-feiyu-mood
```

装完还要把「按谁的对话判心情」的会话绑上（`~/.dsh/feiyu-mood/config.json` 的 `slots[].sessions`）。没绑的话心情不会判定，本插件一直读到 0，骰子永远掷不中。

不想每天手动勾，就再装 [mood-diary-sync](https://github.com/cwhong4/mood-diary-sync) —— 它只认「标题改成日期」的会话，新的一天自动接上。

### 其余

2. **DSH 本体**：要能跑 `dsh --profile headless`（每次真要说话时会起一次模型）
3. **Python 3** + `bilibili-api-python`（发私信用）
4. **B 站登录凭证**：`sessdata` / `bili_jct` / `buvid3` / `dedeuserid`
5. **收件人的 UID**：想让谁收到（一般是你自己）

---

## 一起装更好用的

| 插件 | 管什么 | 下载 |
|---|---|---|
| **本插件** mood-dm-watch | 没事的时候，按心情找你说话 | 就在这 |
| [dsh-dm-reply](https://github.com/cwhong4/dsh-dm-reply) | 收到私信 / 视频 @ 的时候回一句 | [Releases](https://github.com/cwhong4/dsh-dm-reply/releases) |

一个管「主动想起你」，一个管「你来了就应声」。两个都只读同一个 B 站凭证，互不打架，可以一起装。

---

## 安装

```bash
git clone https://github.com/cwhong4/mood-dm-watch.git
cd mood-dm-watch
pip install -r requirements.txt

./install.sh                       # 复制到 $DSH_HOME/local-plugins/ 并登记到 cordis.patch.yml
echo '{"uid": 你的UID}' > ~/.dsh/mood-dm/config.json
```

然后重启一次 DSH（插件在 bundle 层组装）。不想重启也可以先手动跑：

```bash
node ~/.dsh/local-plugins/mood-dm-watch/daemon.mjs
```

### 凭证怎么填

最省事：放到 `~/.dsh/bili-duty/bili_credential.json`（如果装过 DSH 的 bili 相关插件，通常已经在这）：

```json
{ "sessdata": "...", "bili_jct": "...", "buvid3": "...", "dedeuserid": "..." }
```

也可以走环境变量：

```bash
export BILI_SESSDATA=... BILI_JCT=... BUVID3=... DEDEUSERID=...
```

或者用 `MOOD_DM_CRED=/path/to/credential.json` 指定别的位置。

自检：

```bash
python3 send_dm.py --check
```

返回 `{"success": true, ...}` 就说明凭证能用。

---

## 配置

全部走环境变量，都有默认值：

| 变量 | 默认 | 作用 |
|---|---|---|
| `MOOD_DM_WINDOW_MIN` | `45` | 一格多少分钟（掷骰周期） |
| `MOOD_DM_TICK_MS` | `60000` | 多久看一眼时间到没到 |
| `MOOD_DM_UID` | 读 `config.json` 的 `uid` | 收私信的人 |
| `MOOD_DM_DAILY` | `48` | 一天最多几条（防刷屏） |
| `MOOD_DM_MEMORY_DIR` | 读 `config.json` 的 `memoryDir` | 日记写到哪，留空不写 |
| `MOOD_DM_PYTHON` | 自动探测 | 哪个 python 来发私信 |
| `MOOD_DM_CRED` | 自动探测 | 凭证文件位置 |
| `MOOD_DM_DRY` | 关 | `1` = 只写日志不真发 |
| `MOOD_DM_ONLY_CHANGE` | 关 | `1` = 只在心情跨区间 / 明显变化时才发 |
| `MOOD_DM_FORCE` | 关 | `1` = 忽略去重，强制发一条（测试用，配合 `MOOD_DM_ONCE=1`） |
| `MOOD_DM_ONCE` | 关 | `1` = 跑一轮就退出 |

`MOOD_DM_UID` 写进 `~/.dsh/mood-dm/config.json` 更省事：

```json
{ "uid": 123456789, "memoryDir": "/root/workspace/mianmian" }
```

---

## 测试

先跑一轮不真发：

```bash
MOOD_DM_DRY=1 MOOD_DM_FORCE=1 MOOD_DM_ONCE=1 node daemon.mjs
```

看日志里写了什么：

```bash
tail -f ~/.dsh/mood-dm/watch.log
```

确认没问题，去掉 `MOOD_DM_DRY` 再跑一轮，手机上就能收到私信了。

---

## 文件

```
mood-dm-watch/
├── index.mjs        DSH 插件入口（引擎启动时托管 daemon）
├── daemon.mjs       看守 + 挑语气 + 组装句子
├── send_dm.py       B 站私信发送器（bilibili-api）
├── install.sh       安装到 $DSH_HOME/local-plugins/
├── requirements.txt
└── README.md
```

运行时会写：

- `~/.dsh/mood-dm/work.log` —— 日志
- `~/.dsh/mood-dm/state.json` —— 上次说了什么、今天发了几条

---

## 注意

- **B 站私信有频率限制**。默认 1 小时一条已经比较克制；把它调到几分钟，很容易被风控或者被对方当骚扰。
- 文案只有几套变体轮换，连着看会重样。想让语气更像自己，直接改 `daemon.mjs` 里的 `VOICE` 和 `gapText`。
- 需要 dsh-feiyu-mood 至少判定过一次，否则读不到心情（日志会写「读不到心情」）。
- 只用 DSH 原本开放的扩展接口（web 路由 + 本地文件），不改宿主代码。

## 更新日志

### 2026-12-09

- **不再是固定频率**：改成固定时长一格（默认 45 分钟），心情多少点就是多少概率，掷中了再在格子里随机挑个时刻发
- **对话影响心情**：掷骰前先读最近的私信，你刚说完话 +4、一整天没声 −6，说高兴的话 +2、说丧的话 +1（最多 ±12，不写回 feiyu-mood）
- **说过的话记进当天日记**：`<memoryDir>/日记/<日期>.md`，当天已存在就往后接
- 新增 `MOOD_DM_WINDOW_MIN` / `MOOD_DM_MEMORY_DIR`，`MOOD_DM_DAILY` 默认从 26 提到 48

### 2026-12-08

- 首版：每小时读一次心情，挑一句发私信

## License

MIT
