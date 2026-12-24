# BMI Calculator

純靜態的英文 BMI 計算網頁，零執行期依賴、沒有建置步驟，直接用瀏覽器開 `index.html` 就能用。

## 檢查指令

```
node tools/run-checks.mjs
```

本機和 CI（`.github/workflows/check.yml`）跑的是同一支，不需要安裝任何套件，以 Node 22 驗證過。宣告完成前一定要跑，並把實際輸出貼在 PR。

有測試失敗、被 skip、標成 todo，或某個測試檔沒有任何測試，指令都會以 exit 1 結束。

改到畫面、樣式或操作流程時，另外跑版面檢查（CI 是 `.github/workflows/layout.yml`）：

```
npm ci --prefix tools/layout --ignore-scripts
tools/layout/node_modules/.bin/playwright install --only-shell chromium
node tools/layout/check.mjs --screenshots <資料夾>
```

它用 Chromium 開啟 `index.html`，在每種螢幕尺寸操作一次所有功能，每一步都量測有沒有橫向捲動、超出邊界、被切掉、重疊或太小的按鈕。`--screenshots` 可省略。exit 0 是通過，1 是失敗，2 是缺 Playwright 或瀏覽器而沒有執行（`NOT RUN`），不可當成通過。Playwright 只是開發工具，`tools/run-checks.mjs` 不需要它。

每天的健康檢查是 `node tools/health-check.mjs`：跑上面兩項檢查，再和基準版本比搜尋速度。exit 0 是健康，1 是退步，2 是有項目沒跑，不可當成健康。基準、門檻與排程的規則在 `docs/health-check.md`。

## 架構

| 路徑 | 內容 |
| --- | --- |
| `src/bmi.js` | 計算、分類、輸入驗證。全是純函式，不碰 DOM、儲存或網路 |
| `src/records.js` | 測量紀錄的驗證、搜尋、CSV 與儲存格式。全是純函式 |
| `src/records-panel.js`、`src/records.css` | 測量紀錄區塊：接畫面、`localStorage`、檔案匯入匯出 |
| `src/units.js` | 英制（ft、in、lb）與公制的換算和英制輸入驗證，純函式 |
| `src/unit-switch.js` | Metric／Imperial 按鈕與欄位的接線；`UnitSwitch.readMetric()` 是讀取表單的唯一入口 |
| `src/theme.css` | 所有顏色（淺色與深色各一個值）與切換按鈕的樣式 |
| `src/theme.js` | 深色模式：套用已儲存的選擇、切換按鈕 |
| `index.html` | 畫面、樣式，以及把表單接到 `Bmi.evaluateInputs()` 的程式 |
| `tests/*.test.mjs` | 測試，用 Node 內建的 `node:test` |
| `tests/units.test.mjs` | 英制換算、驗證、切換的固定案例與性質測試 |
| `tests/properties.test.mjs` | 性質測試：固定種子亂數，每項性質 1000 輪（不可低於 200） |
| `tests/eval.test.mjs`、`tests/eval-cases.json` | 固定 eval 題，從頁面輸入並比對畫面，全過才算過 |
| `tests/external-resources.test.mjs` | `index.html` 與 CSS 只能載入本地檔案 |
| `tests/violations.test.mjs` | 反例：在副本逐一故意違規，確認對應的測試會失敗 |
| `tests/helpers/page.mjs` | 不開瀏覽器就能載入 `index.html` 的簡易假 DOM |
| `tests/helpers/random.mjs` | 固定種子的亂數產生器，以及強制至少 200 輪的 `rounds()` |
| `tools/run-checks.mjs` | 統一檢查指令 |
| `tools/layout/` | 版面檢查：`check.mjs` 是操作流程與螢幕尺寸，`measure.mjs` 是在頁面內執行的版面判斷，套件版本固定在 `package-lock.json` |
| `tools/health-check.mjs`、`tools/health-baseline.json` | 每日健康檢查與它的基準；測試或版面步驟變多時調高基準與 `tests/health-check.test.mjs` 的下限，不可為了通過而調低 |
| `tools/bench-search.mjs`、`docs/search-performance.md` | 5 萬筆紀錄逐字搜尋的量測指令（需要 Playwright，不在統一檢查內）與結果 |
| `.github/workflows/` | 三個獨立的 PR workflow：`check.yml`（Test）、`security-review.yml`、`privacy-review.yml`；後兩者共用 `ai-review.yml`。版面檢查另有 `layout.yml` |
| `tools/ai-review-diff.mjs`、`tools/ai-review-verdict.mjs` | AI 審查用：產生要審查的變更、判定審查結果 |
| `docs/ai-review.md` | AI 審查的看法、secret 設定步驟、安全設計與限制；改 workflow 前先讀 |
| `docs/review-findings.md` | 過去審查意見的統計、每一筆的連結，以及由此而來的檢查規則 |
| `docs/boris-method.md` | 工作方法示範的成果、PR 連結、實測數字與限制，是 2026-12-24 的紀錄 |
| `README.md`、`docs/user-guide.md` | 給使用者看的介紹與操作說明；改到畫面文字或行為時要一起更新 |

- 頁面的結果只來自 `Bmi.evaluateInputs(heightRaw, weightRaw)`。它回傳 `{ ok: false, error }` 或 `{ ok: true, bmi, bmiText, category }`，所以不合法的輸入不會帶有結果。計算邏輯不要寫回 `index.html`。另外只用 `Bmi.looksSwapped()` 決定是否顯示填反提醒，它不影響結果。
- 內部一律公制，英制只在輸入與顯示時換算。頁面用 `UnitSwitch.readMetric()` 取得公制文字，再交給 `Bmi.evaluateInputs()`；要儲存或匯出身高體重時也用它，不要直接讀欄位。
- 切換單位時，欄位顯示的是四捨五入到小數一位的換算值，計算仍用使用者最後輸入的那個單位的原始值，所以切換不會改變 BMI 或分類。
- 英制的範圍就是公制範圍，不另訂一套。英尺只收整數，因為 `5.11` 常被用來表示 5 呎 11 吋。
- `src/` 的檔案必須是傳統 script，不可用 `type="module"` 或 `import`／`export`：瀏覽器會擋掉 `file://` 下的 ES module。檔尾的 `module.exports` 是給 Node 測試用的，因此也不要加入設了 `"type": "module"` 的 `package.json`。
- `index.html` 載入 script 只能寫成 `<script src="src/檔名.js">`，測試會擋掉其他寫法，包括外部網址。
- `index.html` 不可有 HTML 註解：測試用正規表示式讀頁面，註解可能讓內容躲過檢查。說明寫在 CSS 或 script 的註解。
- 顏色只在 `src/theme.css` 用 `light-dark(淺色, 深色)` 定義，其他地方一律用 `var(--名稱)`，新元素就會自動支援深色模式。測試會擋掉寫死的顏色、未定義的變數和不足的對比度；新增文字與背景的組合時，要加進 `tests/theme.test.mjs` 的對比清單。
- 尺寸用 `rem`，寬度不可寫死：手機把文字放大到 200% 時不可破版。`min(…rem, …vw)` 的 `vw` 上限就是為此而設，不可拿掉。
- `src/theme.js` 必須在 `<head>` 載入，才能在第一次繪製前套用主題，避免閃爍。
- 假 DOM 只支援頁面目前用到的功能。頁面用到新的瀏覽器 API 時，在 `tests/helpers/page.mjs` 補上。

## 新增檢查

在 `tests/` 新增一個 `*.test.mjs` 檔，檢查指令會自動執行，不用改 `tools/run-checks.mjs` 或 workflow。

每個測試檔至少要有一個反例：在 `tests/violations.test.mjs` 的 `violations` 加一列，寫明改哪個檔、怎麼違規、哪個測試必須失敗。沒有反例，檢查指令會失敗。反例因為程式改寫而套用不上時，更新那一列，不可刪除。

亂數測試一律用 `for (const round of rounds(ROUNDS))`，低於 200 輪會失敗。新增 eval 題時，把 `MIN_QUESTIONS` 調高到新的題數，不可調低。

新增畫面功能時，也在 `tools/layout/check.mjs` 的 `useEveryFeature` 加上操作步驟。

性質測試和 eval 的預期值都獨立於 `src/bmi.js`，不可改成從程式匯入或複製程式的輸出。性質測試失敗時，訊息會附種子、輪次和輸入值，重跑會得到同樣的結果。

## 已確認的行為

- 分類採 WHO 切點 18.5／25／30，用未四捨五入的 BMI 判斷。因此 24.96 顯示為 25.0，分類仍是 Normal。
- `getCategory` 的 `1e-9` 容差是必要的：160 cm／64 kg 剛好是 25，浮點數卻算成 24.999999999999996，必須是 Overweight。
- 顯示的 BMI 一律用 `Bmi.formatBmi(bmi)`，四捨五入到小數一位，不可直接用 `toFixed(1)`：200 cm／89.8 kg 剛好是 22.45，浮點數卻略小，會少顯示 0.1。它同樣加 `1e-9` 容差，只影響顯示，不影響分類。
- 輸入接受小數逗號（`172,5`）和全形數字、小數點與正負號（`１７２．５`）。逗號一律當小數點，不當千分位，所以 `65,000` 是 65，`65,000.5` 不是數字。
- 編輯身高或體重後，舊結果會隱藏，直到再按 Calculate。錯誤訊息會保留，因為可能是另一欄的錯。
- 身高體重可能填反時只提醒、不阻擋：目前的輸入超出範圍或 BMI 大於 100，而且對調後的 BMI 在 10–60（含端點）才提醒。寧可漏提醒也不誤報，所以 BMI 80 不提醒。只在公制畫面按 Calculate 後判斷；編輯、Reset、切換單位時隱藏。
- 按下按鈕後才出現的提醒，要放在一直顯示的 `role="status"` 外層裡，只切換內層的 `hidden`：螢幕閱讀器不一定會唸出整個從隱藏變成顯示的 live region。
- 超長的數字（例如 400 位數）顯示超出範圍，不是「must be a number」。
- 可接受範圍（含端點）：身高 50–300 cm、體重 10–650 kg。
- 深色模式預設跟隨系統；使用者切換後記在 localStorage 的 `bmi-theme`（只存 `light` 或 `dark`）。切回和系統相同的主題時會刪除紀錄，恢復跟隨系統。
- 介面文字用英文。
- 測量紀錄一律以公制儲存與匯出，只存日期、身高、體重、備註；BMI 與分類每次重算，匯入時忽略 CSV 裡的這兩欄。
- CSV 匯入：好的列照收，壞的列逐列報錯，已存在的相同紀錄略過，所以修正後的檔案可以整份再匯入。
- CSV 匯出會在可能被試算表當成公式的備註前加 `'`（包括分號或逗號後、中間夾引號或隱形字元的寫法），匯入時還原。單次匯入最多 100,000 列。備註與匯入內容不受信任，只能用 `textContent` 顯示。
- 新增任何紀錄來源（例如新的匯入格式或儲存位置）都必須經過 `Records.createRecord()`，不可自行組出紀錄物件：搜尋不會重新驗證紀錄。
- 搜尋用 `Records.createSearch(records)` 產生，紀錄變動時要重新產生；`records-panel.js` 只能透過 `show()` 更換紀錄，否則搜尋會用到舊資料。改到搜尋或清單畫面時，重跑 `node tools/bench-search.mjs`，搜尋＋畫面更新的 p95 要低於 16 ms。
- 刪除單筆用 `Records.removeRecord()`，和匯入略過重複紀錄用同一個鍵（日期、身高、體重、備註）。刪除前要重新讀取 `localStorage`，保留其他分頁新增的紀錄；刪掉最後一筆時移除整個鍵，和 Delete all 後相同。
- 每列的 Delete 按鈕共用 `#records-list` 上的一個監聽，不可每列各掛一個：每打一個搜尋字最多重繪 100 列。按鈕的 `aria-label` 和確認文字要有日期、BMI、分類、身高和體重，才能分辨同一分鐘的兩筆，但不放備註。
- 重繪清單時，沿用上一次畫面上同一個紀錄物件的列；列完全相同時不動 DOM。因此紀錄物件建立後不可修改，要改就換成新的物件。
- 讀不懂的既有紀錄不可覆寫，只有使用者按 Delete all 才刪除。

## 規則

- 從最新的 `main` 開 branch，開 draft PR；一個 PR 只做一件事。
- PR 標題、說明與文件用繁體中文（台灣用語）。
- 測試失敗只能改程式，不可放寬、刪除或跳過測試與門檻。測試本身有錯時，在 PR 說明理由。
- 缺依賴、金鑰或工具時講清楚並停下，不可用假資料或假結果代替。
- 同一個錯誤連續三次沒有進步就停下回報。
- 寫程式的人不可審查自己的 PR；安全與隱私各由獨立的審查者審查。
- PR 檢查列表的「審查結論」顯示 Skipped 就是沒有審查，不是通過；workflow 整體的綠勾也不算數，仍要由獨立的審查者審查。
- workflow 的 action 固定到 commit SHA，權限只給 `contents: read`。AI 審查只用 `CLAUDE_CODE_OAUTH_TOKEN`，不可用 `ANTHROPIC_API_KEY`。
- 不受信任的內容（備註、匯入檔、localStorage、PR 的標題與檔名、模型輸出）不可原樣輸出：頁面只用 `textContent`；workflow 的 `${{ }}` 只能用 `tests/ai-review.test.mjs` 清單裡的運算式；寫進 CI 紀錄前先經過 `toPlainText()`。
- 不加執行期依賴。身高、體重只留在瀏覽器，不可傳到外部。
- 表單欄位只用 `id`，不可加 `name`：script 載入前按 Calculate 會觸發瀏覽器原生送出，有 `name` 的值會出現在網址上。
