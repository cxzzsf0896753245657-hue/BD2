# 棕色塵埃2 隊伍計算器

依你擁有的服裝、強化等級、爆發階段、釋放潛力與裝備，模擬公會首領、魔物討伐等關卡的多回合傷害，排出最高傷害的隊伍。

網站是純靜態頁面（`index.html`、`app.js`、`engine.js`、`data/`、`img/`），用 GitHub Pages 發布。

- `engine.js`：逐回合戰鬥模擬（照 BD2DB 戰鬥模型，我方單數回合、敵方雙數回合），所有名次都以它為準
- `app.js`：介面、服裝能力值計算
- `search.js`：隊伍搜尋（`solve`：整場一套，集束搜尋＋局部改良；`solveSwap`：可換服裝，對「行動表」做擾動再改良）；`worker.js` 在背景執行緒跑同一份搜尋

## 自動更新

`.github/workflows/update-data.yml` 每天台灣時間 04:17 執行 `tools/update.sh`：

1. `fetch.py`：從 BD2DB 首頁找到目前的資料模組，下載後用 `extract.cjs` **只解析語法樹、不執行**，整理到 `raw/`（不進 git）
2. `newcos.py`：BD2DB 有、網站還沒有的服裝會自動建立，並下載頭像（新角色也會建立刻印／覺醒資料）
3. `fill.py`、`tree.py`、`fill2.py`：各等級技能數值、SP、冷卻、技能潛能、爆發、釋放潛力、戰鬥效果模型、裝備、首領範本
   - 也包含召喚物（各等級數值）與公會盟友蘭斯洛特（`data/helpers.json`）
4. 從 BD2 Tactical Compendium 下載裝備預設，`recgear.py` 產生每套服裝的推薦配裝（配裝本體去重後放在 `data/rec.json`，服裝只存代號）
5. `meta.py`：資料有變化才更新 `data/meta.json` 的日期
6. `test.cjs`：檢查引擎規則（回合、冷卻、持續傷害、屬性…）並把每套服裝都跑一次，沒通過就不會提交

資料有變化才會提交，並直接重新部署網站。也可以在 Actions 頁面手動執行「更新資料」。

本機執行：

```bash
pip install pillow
./tools/update.sh
python3 -m http.server -d .   # 然後開 http://localhost:8000
```

### 第一次設定

到 repo 的 **Settings → Pages**，把 **Source** 設成 **GitHub Actions**。之後每次推送到 `main` 或自動更新都會部署。

### 自動建立的新服裝

數值、技能潛能、爆發、戰鬥效果都直接來自 BD2DB，可以馬上參與計算；但「定位」（輸出／輔助）與目標是程式判斷，資料裡標了 `"auto": true`，資料表的「缺漏」欄也會標示，有空時可以人工檢查。

## 資料來源與授權

- 遊戲資料：BD2DB 繁中版（browndust2-db.souseha.com）
- 推薦裝備、傷害公式、魔物討伐對照：[BD2 Tactical Compendium](https://github.com/botan14xd/BD2-Overview)（內容 CC BY 4.0，程式 MIT），本站改寫為繁中
- 技能繁中名稱與 SP：YES-BD2
- 遊戲名稱、角色與圖片的權利屬於 NEOWIZ；本站是玩家自製工具，與官方無關
