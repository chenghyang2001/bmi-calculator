# BMI Calculator

純靜態的英文 BMI 計算網頁，零執行期依賴、沒有建置步驟，直接用瀏覽器開 `index.html` 就能用。

## 檢查指令

```
node tools/run-checks.mjs
```

本機和 CI（`.github/workflows/check.yml`）跑的是同一支，不需要安裝任何套件，以 Node 22 驗證過。宣告完成前一定要跑，並把實際輸出貼在 PR。

有測試失敗、被 skip、標成 todo，或某個測試檔沒有任何測試，指令都會以 exit 1 結束。

## 架構

| 路徑 | 內容 |
| --- | --- |
| `src/bmi.js` | 計算、分類、輸入驗證。全是純函式，不碰 DOM、儲存或網路 |
| `src/records.js` | 測量紀錄的驗證、搜尋、CSV 與儲存格式。全是純函式 |
| `src/records-panel.js`、`src/records.css` | 測量紀錄區塊：接畫面、`localStorage`、檔案匯入匯出 |
| `src/theme.css` | 所有顏色（淺色與深色各一個值）與切換按鈕的樣式 |
| `src/theme.js` | 深色模式：套用已儲存的選擇、切換按鈕 |
| `index.html` | 畫面、樣式，以及把表單接到 `Bmi.evaluateInputs()` 的程式 |
| `tests/*.test.mjs` | 測試，用 Node 內建的 `node:test` |
| `tests/properties.test.mjs` | 性質測試：固定種子亂數，每項性質 1000 輪（不可低於 200） |
| `tests/eval.test.mjs`、`tests/eval-cases.json` | 固定 eval 題，從頁面輸入並比對畫面，全過才算過 |
| `tests/helpers/page.mjs` | 不開瀏覽器就能載入 `index.html` 的簡易假 DOM |
| `tests/helpers/random.mjs` | 固定種子的亂數產生器 |
| `tools/run-checks.mjs` | 統一檢查指令 |

- 頁面只呼叫 `Bmi.evaluateInputs(heightRaw, weightRaw)`。它回傳 `{ ok: false, error }` 或 `{ ok: true, bmi, bmiText, category }`，所以不合法的輸入不會帶有結果。計算邏輯不要寫回 `index.html`。
- `src/` 的檔案必須是傳統 script，不可用 `type="module"` 或 `import`／`export`：瀏覽器會擋掉 `file://` 下的 ES module。檔尾的 `module.exports` 是給 Node 測試用的，因此也不要加入設了 `"type": "module"` 的 `package.json`。
- `index.html` 載入 script 只能寫成 `<script src="src/檔名.js">`，測試會擋掉其他寫法，包括外部網址。
- 顏色只在 `src/theme.css` 用 `light-dark(淺色, 深色)` 定義，其他地方一律用 `var(--名稱)`，新元素就會自動支援深色模式。測試會擋掉寫死的顏色、未定義的變數和不足的對比度；新增文字與背景的組合時，要加進 `tests/theme.test.mjs` 的對比清單。
- `src/theme.js` 必須在 `<head>` 載入，才能在第一次繪製前套用主題，避免閃爍。
- 假 DOM 只支援頁面目前用到的功能。頁面用到新的瀏覽器 API 時，在 `tests/helpers/page.mjs` 補上。

## 新增檢查

在 `tests/` 新增一個 `*.test.mjs` 檔，檢查指令會自動執行，不用改 `tools/run-checks.mjs` 或 workflow。

性質測試和 eval 的預期值都獨立於 `src/bmi.js`，不可改成從程式匯入或複製程式的輸出。性質測試失敗時，訊息會附種子、輪次和輸入值，重跑會得到同樣的結果。

## 已確認的行為

- 分類採 WHO 切點 18.5／25／30，用未四捨五入的 BMI 判斷。因此 24.96 顯示為 25.0，分類仍是 Normal。
- `getCategory` 的 `1e-9` 容差是必要的：160 cm／64 kg 剛好是 25，浮點數卻算成 24.999999999999996，必須是 Overweight。
- 可接受範圍（含端點）：身高 50–300 cm、體重 10–650 kg。
- 深色模式預設跟隨系統；使用者切換後記在 localStorage 的 `bmi-theme`（只存 `light` 或 `dark`）。切回和系統相同的主題時會刪除紀錄，恢復跟隨系統。
- 介面文字用英文。
- 測量紀錄一律以公制儲存與匯出，只存日期、身高、體重、備註；BMI 與分類每次重算，匯入時忽略 CSV 裡的這兩欄。
- CSV 匯入：好的列照收，壞的列逐列報錯，已存在的相同紀錄略過，所以修正後的檔案可以整份再匯入。
- CSV 匯出會在可能被試算表當成公式的備註前加 `'`，匯入時還原。備註與匯入內容不受信任，只能用 `textContent` 顯示。
- 讀不懂的既有紀錄不可覆寫，只有使用者按 Delete all 才刪除。

## 規則

- 從最新的 `main` 開 branch，開 draft PR；一個 PR 只做一件事。
- PR 標題、說明與文件用繁體中文（台灣用語）。
- 測試失敗只能改程式，不可放寬、刪除或跳過測試與門檻。測試本身有錯時，在 PR 說明理由。
- 缺依賴、金鑰或工具時講清楚並停下，不可用假資料或假結果代替。
- 同一個錯誤連續三次沒有進步就停下回報。
- 寫程式的人不可審查自己的 PR；安全與隱私各由獨立的審查者審查。
- 不加執行期依賴。身高、體重只留在瀏覽器，不可傳到外部。
- 表單欄位只用 `id`，不可加 `name`：script 載入前按 Calculate 會觸發瀏覽器原生送出，有 `name` 的值會出現在網址上。
