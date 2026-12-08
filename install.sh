#!/usr/bin/env bash
# 把 mood-dm-watch 装进 DSH：复制到 $DSH_HOME/local-plugins/，并登记到 cordis.patch.yml。
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DSH_HOME_DIR="${DSH_HOME:-$HOME/.dsh}"
PROFILE="${DSH_PROFILE:-web}"
DEST="$DSH_HOME_DIR/local-plugins/mood-dm-watch"
PATCH="$DSH_HOME_DIR/profiles/$PROFILE/cordis.patch.yml"

echo "DSH_HOME = $DSH_HOME_DIR"
echo "profile  = $PROFILE"

if [ ! -d "$DSH_HOME_DIR" ]; then
  echo "找不到 $DSH_HOME_DIR —— 先把 DSH 跑起来，或者 export DSH_HOME=/你的/.dsh" >&2
  exit 1
fi

mkdir -p "$(dirname "$DEST")"
if [ "$SRC_DIR" != "$DEST" ]; then
  rm -rf "$DEST"
  mkdir -p "$DEST"
  cp -r "$SRC_DIR"/. "$DEST"/
  rm -rf "$DEST/.git"
fi
echo "已复制到 $DEST"

mkdir -p "$DSH_HOME_DIR/mood-dm"

if [ -f "$PATCH" ]; then
  if grep -q "mood-dm-watch" "$PATCH"; then
    echo "cordis.patch.yml 里已经有 mood-dm-watch，跳过"
  else
    cat >> "$PATCH" <<EOF

# mood-dm-watch：心情看守 —— 到了点就用对应语气在 B 站私信给主人
- insert:
    - id: mood-dm-watch
      name: $DEST/index.mjs
EOF
    echo "已登记到 $PATCH"
  fi
else
  echo "没找到 $PATCH —— 手动把下面这段加到你的 cordis.patch.yml："
  echo
  echo "- insert:"
  echo "    - id: mood-dm-watch"
  echo "      name: $DEST/index.mjs"
fi

cat <<EOF

接下来：
  1) pip install -r "$DEST/requirements.txt"
  2) 准备 B 站凭证（bili_credential.json 或 BILI_SESSDATA / BILI_JCT 环境变量）
  3) echo '{"uid": 收件人UID}' > "$DSH_HOME_DIR/mood-dm/config.json"
  4) 自检：python3 "$DEST/send_dm.py" --check
  5) 重启一次 DSH，插件会自动起来

想先手动跑：node "$DEST/daemon.mjs"
日志：$DSH_HOME_DIR/mood-dm/watch.log
EOF
