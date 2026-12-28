#!/usr/bin/env bash
# PackForge 视口 Demo：一条命令从零跑起来（下载渲染库 → 编译 → 开窗）
#
#   ./run.sh                      # 默认 1024x576，整包 12 芯
#   ./run.sh 1280 720             # 换窗口尺寸（越大越清晰越慢）
#
# 依赖：Rust 工具链（cargo/rustc）、curl、macOS（Metal）。

set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="${JOLTEON_SRC:-$HOME/.cache/jolteon-src}"
W="${1:-1024}"
H="${2:-576}"

if [ ! -d "$SRC/crates" ]; then
  printf '== 首次运行：下载渲染库源码到 %s（约 16MB）\n' "$SRC"
  mkdir -p "$(dirname "$SRC")"
  curl -sSL https://codeload.github.com/wrong-nebula/jolteon/tar.gz/refs/heads/main \
    | tar xz -C "$(dirname "$SRC")"
  mv "$(dirname "$SRC")/jolteon-main" "$SRC"
fi

mkdir -p "$SRC/crates/viewer/src"
cp "$HERE/main.rs" "$SRC/crates/viewer/src/main.rs"
cp "$HERE/Cargo.toml" "$SRC/crates/viewer/Cargo.toml"

if ! grep -q '"crates/viewer"' "$SRC/Cargo.toml"; then
  awk '!done && /^members = \[$/ {print; print "    \"crates/viewer\","; done=1; next} {print}' \
    "$SRC/Cargo.toml" > "$SRC/Cargo.toml.tmp" && mv "$SRC/Cargo.toml.tmp" "$SRC/Cargo.toml"
fi
if ! grep -q '"crates/viewer"' "$SRC/Cargo.toml"; then
  echo "!! 无法把 crates/viewer 注册进 workspace，请检查 $SRC/Cargo.toml" >&2
  exit 1
fi

echo "== 编译（首次约 40 秒，之后几秒）"
cd "$SRC"
cargo build --release -p viewer

echo "== 开窗"
./target/release/viewer "$HERE/assets/pack12.glb" "${W}x${H}" > /tmp/pf-viewer.log 2>&1 &
PID=$!

# macOS 上这类原生窗口要成为前台窗口才会绘制；只激活，不要模拟点击
# （实测合成点击会让 minifb 的窗口当场退出，所以这里只 set frontmost）
sleep 5
osascript >/dev/null 2>&1 <<'APPLESCRIPT' || true
tell application "System Events"
  set frontmost of first process whose name is "viewer" to true
  delay 0.5
  tell process "viewer"
    set position of window 1 to {80, 100}
  end tell
end tell
APPLESCRIPT

echo "== 已在跑（日志 /tmp/pf-viewer.log）"
echo "   点电芯=拖它  Alt拖=复制  方向键=复制相邻  空白处拖=转视角  滚轮=远近  P=精修  Delete=删  Esc=退出"
wait $PID
