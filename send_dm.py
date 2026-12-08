#!/usr/bin/env python3
"""mood-dm-watch 的发送器：给指定 UID 发一条 B 站私信，结果用 JSON 打到 stdout。

用法：
  python send_dm.py --check                 # 只验凭证能不能用
  python send_dm.py <uid> <text>            # 真发
  python send_dm.py <uid> <text> --dry      # 不发，只打印将要发的内容

凭证从哪来（按顺序）：
  1. 环境变量 BILI_SESSDATA / BILI_JCT / BUVID3 / DEDEUSERID
  2. 环境变量 MOOD_DM_CRED 指的文件
  3. $DSH_HOME/bili-duty/bili_credential.json（DSH 的 bili 插件常用位置）
  4. ~/.dsh/bili_credential.json
  文件格式：{"sessdata": "...", "bili_jct": "...", "buvid3": "...", "dedeuserid": "..."}
"""
import asyncio
import json
import os
import sys
from pathlib import Path


def dsh_home() -> Path:
    return Path(os.environ.get("DSH_HOME") or (Path.home() / ".dsh"))


def cred_candidates() -> list[Path]:
    out = []
    if os.environ.get("MOOD_DM_CRED"):
        out.append(Path(os.environ["MOOD_DM_CRED"]))
    home = dsh_home()
    out += [
        home / "bili-duty" / "bili_credential.json",
        home / "bili_credential.json",
        Path.cwd() / "bili_credential.json",
    ]
    return out


def load_credential():
    from bilibili_api import Credential

    env = {
        "sessdata": os.environ.get("BILI_SESSDATA", ""),
        "bili_jct": os.environ.get("BILI_JCT", ""),
        "buvid3": os.environ.get("BUVID3", ""),
        "dedeuserid": os.environ.get("DEDEUSERID", ""),
    }
    if env["sessdata"] and env["bili_jct"]:
        return Credential(
            sessdata=env["sessdata"],
            bili_jct=env["bili_jct"],
            buvid3=env["buvid3"],
            dedeuserid=env["dedeuserid"],
        )

    for f in cred_candidates():
        try:
            if not f.exists():
                continue
            data = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(data, dict) or not data.get("sessdata"):
            continue
        return Credential(
            sessdata=data.get("sessdata", ""),
            bili_jct=data.get("bili_jct", ""),
            buvid3=data.get("buvid3") or "",
            dedeuserid=data.get("dedeuserid", ""),
        )
    return None


async def send(uid: int, text: str):
    from bilibili_api import session

    cred = load_credential()
    if cred is None:
        return {"success": False, "error": "没有 B 站凭证：设 BILI_SESSDATA/BILI_JCT，或放一个 bili_credential.json"}
    try:
        result = await session.send_msg(
            credential=cred,
            receiver_id=uid,
            msg_type=session.EventType.TEXT,
            content=text.strip(),
        )
    except Exception as e:  # noqa: BLE001
        return {"success": False, "error": str(e)}
    data = result if isinstance(result, dict) else {}
    msg_key = data.get("msg_key") or data.get("msg_seqno")
    if not msg_key:
        return {"success": False, "error": "回执里没有 msg_key，这条大概率没投递", "data": data}
    return {"success": True, "msg_key": msg_key, "receiver_uid": uid}


def check():
    try:
        cred = load_credential()
    except ImportError:
        print(json.dumps({"success": False, "error": "没装 bilibili-api-python：pip install bilibili-api-python"}, ensure_ascii=False))
        return 1
    if cred is None:
        print(json.dumps({"success": False, "error": "没有凭证"}, ensure_ascii=False))
        return 1
    print(json.dumps({
        "success": True,
        "dedeuserid": cred.dedeuserid,
        "has_sessdata": bool(cred.sessdata),
        "has_bili_jct": bool(cred.bili_jct),
        "has_buvid3": bool(cred.buvid3),
    }, ensure_ascii=False))
    return 0


def main():
    args = list(sys.argv[1:])
    if not args or args[0] == "--check":
        sys.exit(check())
    dry = "--dry" in args
    args = [a for a in args if a != "--dry"]
    if len(args) < 2:
        print(json.dumps({"success": False, "error": "用法: send_dm.py <uid> <text> [--dry]"}, ensure_ascii=False))
        sys.exit(2)
    uid = int(args[0])
    text = " ".join(args[1:])
    if dry:
        print(json.dumps({"success": True, "dry": True, "receiver_uid": uid, "text": text}, ensure_ascii=False))
        return
    print(json.dumps(asyncio.run(send(uid, text)), ensure_ascii=False))


if __name__ == "__main__":
    main()
