#!/usr/bin/env bash
# 把 mood-diary-sync（mood-dm-watch 仓库里的 diary-sync/ 目录）装进 DSH：复制到 $DSH_HOME/local-plugins/，并登记到 cordis.patch.yml。
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DSH_HOME_DIR="${DSH_HOME:-$HOME/.dsh}"
PROFILE="${DSH_PROFILE:-web}"
DEST="$DSH_HOME_DIR/local-plugins/mood-diary-sync"
PATCH="$DSH_HOME_DIR/profiles/$PROFILE/cordis.patch.yml"

echo "DSH_HOME = $DSH_HOME_DIR"
echo "profile  = $PROFILE"

if [ ! -d "$DSH_HOME_DIR" ]; then
  echo "找不到 $DSH_HOME_DIR —— 先把 DSH 跑起来，或者 export DSH_HOME=/你的/.dsh" >&2
  exit 1
fi

mkdir -p "$(dirname "$DEST")"
if [ "$SRC_DIR" != "$DEST" ]; then
  rm -rf "$DEST"; mkdir -p "$DEST"
  cp -r "$SRC_DIR"/. "$DEST"/
  rm -rf "$DEST/.git"
fi
echo "已复制到 $DEST"

if [ -f "$PATCH" ]; then
  if grep -q "mood-diary-sync" "$PATCH"; then
    echo "cordis.patch.yml 里已经有 mood-diary-sync，跳过"
  else
    cat >> "$PATCH" <<PATCHEND

# mood-diary-sync：让心情只跟着「标题被改成日期」的记忆会话走
- insert:
    - id: mood-diary-sync
      name: $DEST/index.mjs
PATCHEND
    echo "已登记到 $PATCH"
  fi
else
  echo "没找到 $PATCH —— 手动把下面这段加到 cordis.patch.yml："
  echo "- insert:"
  echo "    - id: mood-diary-sync"
  echo "      name: $DEST/index.mjs"
fi

cat <<EOF2

装好了。前提：
  1) 装了 dsh-feiyu-mood 和 dsh-world（或者你自己那份 world-title-watch）
  2) 会把某段对话的标题改成日期（2026-12-09 / 2026.12.9 / 12-09 都认）
  3) 重启一次 DSH

日志：$DSH_HOME_DIR/feiyu-mood/sync.log
EOF2
