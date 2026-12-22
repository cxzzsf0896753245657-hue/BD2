#!/usr/bin/env bash
# 從 BD2DB 與 BD2 Tactical Compendium 更新網站資料。在 repo 根目錄或 tools/ 執行都可以。
set -euo pipefail
cd "$(dirname "$0")"
[ -d node_modules/acorn ] || npm install --no-audit --no-fund
mkdir -p ../raw/compendium
python3 fetch.py      # 下載並解析 BD2DB 模組（不執行）
python3 newcos.py     # 新服裝：建立基本資料、下載頭像
python3 fill.py       # 技能各等級數值、SP、冷卻、潛能、爆發
python3 tree.py       # 釋放潛力節點
python3 fill2.py      # 戰鬥效果模型、角色星級、裝備、首領
for f in gear-presets character-summary gear-characters; do
  curl -fsSL "https://raw.githubusercontent.com/botan14xd/BD2-Overview/main/docs/assets/data/$f.json" -o "../raw/compendium/$f.json"
done
python3 recgear.py    # 推薦配裝
python3 meta.py
node test.cjs         # 引擎規則與每套服裝的檢查，沒通過就停在這裡、不提交
