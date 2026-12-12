#!/usr/bin/env bash
set -euo pipefail

# My AI Brain CLI (`brain`) 一鍵安裝腳本（零依賴，支援 Linux / macOS）
# 功能：
#   1. 檢查 Node.js >= 20
#   2. 將 `brain` 連結至 ~/.local/bin/brain
#   3. 將 Antigravity Skill 連結至 ~/.gemini/config/skills/my-ai-brain-cli

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "錯誤：找不到 node。請先安裝 Node.js 20 以上版本（建議 Node 24）。" >&2
  exit 1
fi

NODE_MAJOR="$(node -p "Number(process.versions.node.split('.')[0])")"
if [ "${NODE_MAJOR}" -lt 20 ]; then
  echo "錯誤：目前 Node.js 版本過舊（v$(node -v)），請升級至 Node.js 20 以上。" >&2
  exit 1
fi

chmod +x "${REPO_ROOT}/bin/brain.mjs"

mkdir -p "${HOME}/.local/bin"
ln -sfn "${REPO_ROOT}/bin/brain.mjs" "${HOME}/.local/bin/brain"

mkdir -p "${HOME}/.gemini/config/skills"
ln -sfn "${REPO_ROOT}/.agents/skills/my-ai-brain-cli" "${HOME}/.gemini/config/skills/my-ai-brain-cli"

echo "已安裝 brain CLI：${HOME}/.local/bin/brain"
echo "已註冊全域 Antigravity Skill：${HOME}/.gemini/config/skills/my-ai-brain-cli"

case ":${PATH}:" in
  *":${HOME}/.local/bin:"*) ;;
  *)
    echo ""
    echo "注意：${HOME}/.local/bin 尚未加入 PATH，請將以下指令加入 ~/.bashrc 或 ~/.zshrc："
    echo "  export PATH=\"\${HOME}/.local/bin:\${PATH}\""
    ;;
esac

echo ""
echo "下一步：請執行以下命令，透過瀏覽器 Google 登入連結你的 My AI Brain 帳戶："
echo "  brain login"
