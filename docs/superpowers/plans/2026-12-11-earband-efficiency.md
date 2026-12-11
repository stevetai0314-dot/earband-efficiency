# 耳帶機台計數登記系統 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 作業員用網頁每天抄耳帶機台計數，GAS 寫入 Google Sheets；主管在試算表補時間與異常，效率、產量、月效率表由公式算出。

**Architecture:** 前端純 HTML + Vanilla JS（GitHub Pages），計算邏輯抽成 `calc.js` 純函式（前端與 Node 測試共用）。後端為綁定試算表的 Apps Script `Code.gs`：`setupSheets()` 建立所有分頁與公式，`doGet` 只讀「最新計數」等小分頁，`doPost` 寫「每日紀錄」並更新「最新計數」。

**Tech Stack:** HTML5 / Vanilla JS、Google Apps Script（V8）、Google Sheets、Node 22 `node:test`（僅測試用）

**Spec:** `docs/superpowers/specs/2026-12-11-earband-efficiency-design.md`、`docs/計算邏輯說明.md`

## Global Constraints

- 機台範圍 #31–#142；分頁 8 頁、兩排一頁：31–44、45–58、59–72、73–86、87–100、101–114、115–128、129–142
- 規格空白的機台不顯示（目前 38–44、136–139）
- 一天抄一次；沒有停機按鈕；未填不寫入
- 抄表人必填；名單來自「抄表人」分頁，也可直接打字
- 運轉分鐘：`last − now`；若 `< −1` 則 `+ cycle`（落帶）；換規格日 舊段 `= last`、新段 `= newCycle − now`
- 異常：運轉分鐘 `< 0` 或 `> 1440` → 標「待確認」，仍可送出
- 換規格時間算在新規格段；新規格列開始時間為公式且保護
- 效率不設上限；月報規格效率 = Σ運轉 ÷ Σ理論（只計有理論分鐘的列）
- 日期一律以 `Asia/Taipei` 格式 `yyyy/MM/dd`
- doPost 成功回傳 `{status:'ok', ...}`；前端收到才清草稿
- 卡片版面 1：機台號左、上次計數在本次計數上、運轉分鐘右側大字
- UI 文案中文

## Review Focus

1. 同一天重複送出 → 不重複寫列；系統欄位覆蓋、主管已填欄位保留；「上次計數」仍顯示前一天值（Task 2 測 `pickLast`、Task 3 測 upsert 鍵）
2. 機台第一次抄表（沒有上次計數）→ 運轉分鐘空白、不標異常、仍寫入（Task 1 測）
3. 換規格日但前一個規格是空白（新裝機）→ 不算換規格（Task 2 測）
4. 理論時間跨午夜或剛好 24 小時（08:00→08:00）→ 1440 分，不是 0（Task 3 公式，手動驗證列於部署說明）
5. 網路失敗 / GAS 未部署 → 保留草稿、顯示錯誤，不清資料（Task 4 手動驗證）

---

### Task 1: 計算核心 `calc.js`

**Files:**
- Create: `calc.js`
- Test: `tests/calc.test.js`

**Interfaces:**
- Produces（瀏覽器掛在 `window.EarCalc`，Node 用 `module.exports`）:
  - `calcRun({last, now, cycle, change}) -> {empty, first, run, dropped, change, oldRun, newRun, err}`
    - `now` 為 `''`/`undefined` → `{empty:true}`
    - `last` 為 `null` → `{first:true, run:null, err:false}`
    - `change = {newCycle}` 時用換規格公式
  - `MAX_RUN = 1440`
  - `buildRecords(machines, inputs) -> [{machine, spec, last, count, run, dropped, flag}]`
    - `machines`: doGet 的 machines 陣列；`inputs`: `{id: '數字字串'}`
    - 換規格機台輸出兩筆（舊：`count:0, run:oldRun`；新：`last:newCycle`）；`flag` 為 `'待確認'` 或 `''`
  - `summarize(machines, inputs) -> {total, done, missing:[id], abnormal:[{id, run}], changed:[{id, from, to}]}`

- [ ] **Step 1: 寫測試** — 案例：一般 4450→3973 = 477；落帶 80→2500 cycle 2800 = 380 且 dropped；換規格 696、2500、newCycle 2800 → oldRun 696 / newRun 300 / run 996；空白 → empty；首次（last null）→ first、run null、err false；200 vs last 38 cycle 2800 → 2638 err；`buildRecords` 對換規格輸出 2 筆且第一筆 count 0；`summarize` 計數正確
- [ ] **Step 2:** `node --test tests/` → FAIL（module not found）
- [ ] **Step 3:** 實作 `calc.js`（UMD 小殼：`typeof module` 判斷）
- [ ] **Step 4:** `node --test tests/` → PASS
- [ ] **Step 5:** Commit

### Task 2: 後端讀取 `Code.gs`（doGet＋純函式）

**Files:**
- Create: `Code.gs`
- Test: `tests/gas.test.js`（用 `vm` 載入 `Code.gs`，只測純函式）

**Interfaces:**
- Consumes: 試算表分頁（Task 3 建立）
- Produces:
  - `resolveSpecs(specRows, today) -> {id: {spec, change:{from,to}|null}}` — `specRows` = `[[機台號, 規格, 生效日期字串]]`；取 `生效日期 ≤ today` 的最新一列；若最新列生效日 = today 且前一列規格非空且不同 → `change`；規格空白 → 不列入
  - `pickLast(row, today) -> {last:{count,date}|null, todayValue:number|null}` — `row` = `[機台號, 計數, 日期, 規格, 前次計數, 前次日期]`；`日期 === today` 時 last 用前次、todayValue 用計數
  - `doGet()` 回傳 `{today, readers:[...], specs:{規格:{cycle,kgHr}}, machines:[{id, spec, cycle, change:{from,to,newCycle,oldCycle}|null, last, todayValue}]}`（machines 依 id 排序）
  - 分頁名常數：`TAB = {SPEC:'規格參數', MACHINE:'機台規格', READER:'抄表人', DAILY:'每日紀錄', LATEST:'最新計數', MONTH:'月效率表'}`

- [ ] **Step 1: 寫測試** — `resolveSpecs`：生效日在未來的列被忽略；12/11 由 EK39-01→EK39 得 change；前一規格空白 → change null；規格空白 → 不在結果中。`pickLast`：日期=今天 → last=前次、todayValue=計數；日期<今天 → last=計數、todayValue null；row 為 undefined → last null
- [ ] **Step 2:** `node --test tests/` → FAIL
- [ ] **Step 3:** 實作純函式與 `doGet`（`SpreadsheetApp.getActiveSpreadsheet()`；日期 `Utilities.formatDate(d,'Asia/Taipei','yyyy/MM/dd')`；試算表的 Date 值先轉字串再比較）
- [ ] **Step 4:** `node --test tests/` → PASS
- [ ] **Step 5:** Commit

### Task 3: 後端寫入＋試算表建置

**Files:**
- Modify: `Code.gs`
- Test: `tests/gas.test.js`

**Interfaces:**
- Produces:
  - `doPost(e)` — body `{date, reader, records}`（records 為 Task 1 `buildRecords` 輸出）；`reader` 空白 → `{status:'error', message:'抄表人必填'}`；成功 `{status:'ok', written:n}`
  - `recordKey(date, machine, spec) -> 'date|machine|spec'` — upsert 鍵；同鍵只覆蓋系統欄（A–J），K 之後保留
  - `setupSheets()` — 建立 6 分頁（已存在則不覆蓋資料）、預填規格參數與機台規格（2026/12/04 生效）、每日紀錄表頭＋保護系統欄、月效率表公式；`onOpen` 加選單「耳帶系統 → 初始化分頁 / 重建月效率表 / 重建最新計數」
  - `rebuildLatest()` — 從每日紀錄重算最新計數
- 每日紀錄欄位：A 時間戳記｜B 日期｜C 抄表人｜D 機台號｜E 規格｜F 上次計數｜G 本次計數｜H 運轉分鐘｜I 落帶｜J 標記｜K 開始時間｜L 結束時間｜M 理論分鐘｜N 效率｜O kg/hr｜P 預估產量kg｜Q 斷OP｜R 斷DTY｜S 斷針｜T 換OP｜U 換DTY｜V 廢品kg｜W 備註
  - 新規格列 K = 公式 `=L{舊列}`（保護）；M = `IF(OR(K="",L=""),"",IF(L<=K,L-K+1,L-K)*1440)`；N = `IFERROR(H/M,"")`；O = VLOOKUP 規格參數；P = `IFERROR(H/60*O,"")`；J=待確認 時整列淡紅（條件格式）
- 月效率表：B1 月份（日期）；列 = 該月每日；欄 = 規格參數中的規格＋當日總效率、廢品、斷OP、斷DTY、落帶；格內 `SUMIFS(H,B,日期,E,規格,M,">0")/SUMIFS(M,…)`；底部總計列＋前 2 月總效率

- [ ] **Step 1: 寫測試** — `recordKey` 格式；doPost 純部分抽成 `validatePayload(body) -> string|null`：reader 空白回錯誤訊息、records 非陣列回錯誤、正常回 null
- [ ] **Step 2:** FAIL → **Step 3:** 實作 → **Step 4:** PASS
- [ ] **Step 5:** Commit

### Task 4: 正式前端 `index.html`

**Files:**
- Create: `index.html`（由 `preview/index.html` 演化，版面 1）
- Create: `demo.js`（`GAS_URL` 空白或 `?demo=1` 時的假資料，形狀同 doGet）

**Interfaces:**
- Consumes: `EarCalc.*`（Task 1）、doGet / doPost 形狀（Task 2、3）
- 行為：載入 doGet → 依 8 分頁渲染；抄表人 `<input list>`＋`<datalist>`；`todayValue` 存在時預填；草稿 localStorage（key 含日期，草稿優先於 todayValue）；送出前確認視窗（已填/未填/異常）；抄表人空白 → 不開視窗、輸入框標紅；POST `Content-Type: text/plain`；成功 → 結果畫面＋清草稿；失敗 → 錯誤訊息、保留草稿

- [ ] **Step 1:** 實作
- [ ] **Step 2:** headless Chrome 以 `?demo=1` 驗證：8 分頁、輸入 94=3973 顯示 477、抄表人空白按送出被擋、送出後結果畫面
- [ ] **Step 3:** Commit

### Task 5: 文件與發佈

**Files:**
- Create: `README.md`（功能、部署步驟、分頁說明、連結計算邏輯說明）
- Keep: `preview/`、`docs/`

- [ ] **Step 1:** README（部署：新試算表 → 擴充功能 → Apps Script 貼 Code.gs → 執行 setupSheets 授權 → 部署網路應用程式（我自己／所有人）→ URL 貼進 index.html `GAS_URL`）
- [ ] **Step 2:** `gh repo create stevetai0314-dot/earband-efficiency --public --source . --push`，啟用 Pages（main / root）
- [ ] **Step 3:** 確認 Pages URL 回 200
