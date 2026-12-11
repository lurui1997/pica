#!/usr/bin/env sh
set -eu

REPO_URL="${PICA_REPO_URL:-https://github.com/lurui1997/pica.git}"
INSTALL_DIR="${PICA_INSTALL_DIR:-$HOME/.pica/app}"
BIN_DIR="$HOME/.local/bin"
BIN_PATH="$BIN_DIR/pica"

if [ "${1:-}" = "--uninstall" ]; then
  rm -f "$BIN_PATH"
  rm -rf "$INSTALL_DIR"
  echo "✓ 已卸载灵鹊 Pica CLI 与程序目录 ($INSTALL_DIR)"
  echo "  注意：你的本地配置与密钥保留在 $HOME/.pica/secrets.json（如需彻底删除请手动清理）"
  exit 0
fi

echo "==> 正在安装灵鹊 Pica (magpie-inspired AI Agent 调度网关)..."

if ! command -v git >/dev/null 2>&1; then
  echo "错误：未检测到 git，请先安装 git。" >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "错误：未检测到 Node.js，请先安装 Node.js 18+。" >&2
  exit 1
fi

NODE_MAJOR="$(node -p "parseInt(process.versions.node.split('.')[0], 10)")"
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "错误：需要 Node.js 18 及以上版本（当前为 $(node -v)）。" >&2
  exit 1
fi

mkdir -p "$(dirname "$INSTALL_DIR")"
if [ -d "$INSTALL_DIR/.git" ]; then
  echo "==> 检测到已有安装目录，正在更新：$INSTALL_DIR"
  git -C "$INSTALL_DIR" pull --ff-only
else
  rm -rf "$INSTALL_DIR"
  echo "==> 正在克隆仓库到：$INSTALL_DIR"
  git clone --depth=1 "$REPO_URL" "$INSTALL_DIR"
fi

echo "==> 安装依赖并构建前端控制平台与 Node.js CLI..."
(
  cd "$INSTALL_DIR"
  npm install --no-audit --no-fund
  npm run build
)

mkdir -p "$BIN_DIR"
ln -sf "$INSTALL_DIR/bin/pica.mjs" "$BIN_PATH"
chmod +x "$INSTALL_DIR/bin/pica.mjs" "$INSTALL_DIR/dist/cli.mjs"

echo ""
echo "✓ 安装完成：$BIN_PATH -> $INSTALL_DIR/bin/pica.mjs"

case ":$PATH:" in
  *":$BIN_DIR:"*)
    ;;
  *)
    echo ""
    echo "提示：$BIN_DIR 当前不在 PATH 中，可执行以下指令将其加入环境变量："
    echo "  export PATH=\"$BIN_DIR:\$PATH\""
    ;;
esac

echo ""
"$BIN_PATH" doctor
