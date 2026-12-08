# mood-dm-watch

看住 [dsh-feiyu-mood](https://www.npmjs.com/package/dsh-feiyu-mood) 的心情值，按固定节奏（默认 **1 小时**）用 **B 站私信**给你发一句话。

喜欢的话加个星标哦。

不是定时播报数字。心情不直接说出口，只融在语气里：

- 高兴的时候，会撒娇、分享、说想你
- 闷的时候，会埋怨你没理她、吐槽事情
- 很久没你的消息，她自己会提一句「一天了，都没你的消息」

它只**读**心情，不改心情；判定仍然由 dsh-feiyu-mood 自己在每一轮对话后做。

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

1. **DSH**，并且装了 `dsh-feiyu-mood`，已经在设置里绑定了会话（没绑的话心情不会判定）
2. **Python 3** + `bilibili-api-python`
3. **B 站登录凭证**：`sessdata` / `bili_jct` / `buvid3` / `dedeuserid`（私信要用它发）
4. **收件人的 UID**：你想让谁收到（一般是你自己）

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
| `MOOD_DM_INTERVAL` | `3600` | 多少秒说一次 |
| `MOOD_DM_UID` | 读 `config.json` 的 `uid` | 收私信的人 |
| `MOOD_DM_DAILY` | `26` | 一天最多几条（防刷屏） |
| `MOOD_DM_PYTHON` | 自动探测 | 哪个 python 来发私信 |
| `MOOD_DM_CRED` | 自动探测 | 凭证文件位置 |
| `MOOD_DM_DRY` | 关 | `1` = 只写日志不真发 |
| `MOOD_DM_ONLY_CHANGE` | 关 | `1` = 只在心情跨区间 / 明显变化时才发 |
| `MOOD_DM_FORCE` | 关 | `1` = 忽略去重，强制发一条（测试用，配合 `MOOD_DM_ONCE=1`） |
| `MOOD_DM_ONCE` | 关 | `1` = 跑一轮就退出 |

`MOOD_DM_UID` 写进 `~/.dsh/mood-dm/config.json` 更省事：

```json
{ "uid": 123456789 }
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

## License

MIT
