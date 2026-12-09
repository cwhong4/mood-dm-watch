# mood-diary-sync

**给 [dsh-feiyu-mood](https://github.com/Yuuyuko-uu/dsh-feiyu-mood) 的一个补丁插件：让心情只跟着「记忆对话」走。**

喜欢的话加个星标哦。

---

## 它解决什么

[dsh-feiyu-mood](https://github.com/Yuuyuko-uu/dsh-feiyu-mood) 是 [Yuuyuko-uu](https://github.com/Yuuyuko-uu) 写的，靠绑定若干 DSH 会话来判心情。它很准，但有个麻烦：**你每天新开一段对话，就得手动去设置里再勾一次**，忘了勾，新聊的那些就不进心情。

它真正想跟着的其实是「记忆对话」——就是你特意把标题改成日期的那几段（`2026-12-09`、`2026.12.9`、`12-09` 都算，`dsh-world` / world-title-watch 会把它们写进日记目录）。

这个插件干的就一件事：

```text
发现新的日期会话（就是当天的日记对话）
  → 自动加进 feiyu-mood 的绑定
  → 老的不动（记忆是累积的）
  → 不用重启引擎
```

于是心情是从**当天的日记对话**里长出来的，你不用再每天去勾一次。

---

## 怎么判「哪段算记忆对话」

读 `~/.dsh/world-title-watch/state.json`，取 `recorded === true` 且带 `dateStr` 的会话 —— 也就是已经落进日记目录的那些。

没有 world-title-watch 的话，这个插件什么都不会做（也不会出错）。

---

## 装

```bash
bash install.sh
```

它会复制到 `$DSH_HOME/local-plugins/mood-diary-sync/`，并在 profile 的 `cordis.patch.yml` 里登记一行。装完重启一次 DSH。

也可以走包安装：

```bash
dsh plugin --profile web add link:/path/to/mood-diary-sync
```

### 前提

| 要什么 | 说明 |
|---|---|
| [dsh-feiyu-mood](https://github.com/Yuuyuko-uu/dsh-feiyu-mood) | 心情本体，必须 |
| `world-title-watch` | 判断「哪段是记忆对话」的依据。它是 [dsh-world](https://www.npmjs.com/package/dsh-world) 那套的一部分，或者你自己写一份也行，只要产出同样格式的 `state.json` |
| 会改标题 | 你得真的把想记住的那段对话标题改成日期 |

---

## 它怎么做到的

两条路都走，哪条能成就哪条：

1. `POST /dsh-feiyu-mood/config` —— 插件内存里立即生效（用 `.credentials.yaml` 里的 browser-session secret 自签一个 cookie）
2. 同时写 `~/.dsh/feiyu-mood/config.json` —— 万一插件没在跑、或者 POST 失败，下次启动也读得到

一分钟看一眼，只在发现新的日期会话时才动手，之后安静。

日志：`~/.dsh/feiyu-mood/sync.log`

---

## 配置

| 环境变量 | 默认 | 作用 |
|---|---|---|
| `MOOD_SLOT` | `mianmian` | 往哪个 slot 上加（找不到就用第一个） |
| `MOOD_SYNC_INTERVAL` | `60000` | 多久看一次（毫秒） |
| `MOOD_URL` | `http://127.0.0.1:3080` | DSH 的地址 |
| `DSH_HOME` | `~/.dsh` | |

---

## 和谁一起用

- [dsh-feiyu-mood](https://github.com/Yuuyuko-uu/dsh-feiyu-mood) —— 心情本体，本插件是它的补丁
- [mood-dm-watch](https://github.com/cwhong4/mood-dm-watch) —— 按心情的概率，用 B 站私信主动找你说话
- [dsh-dm-reply](https://github.com/cwhong4/dsh-dm-reply) —— 收到私信 / 视频 @ 就回一句

三个接起来就是：**日记里的对话养出心情 → 心情决定什么时候想找你 → 你来了就应声。**

---

## License

MIT
