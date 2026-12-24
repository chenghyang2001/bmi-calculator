# BMI Calculator

輸入身高和體重就能算出 BMI 的靜態網頁。不用安裝，用瀏覽器開啟 `index.html` 就能使用；身高、體重與紀錄都不會傳到外部。

網頁介面是英文，這份文件和[操作說明](docs/user-guide.md)是繁體中文。

<img src="docs/images/desktop.png" width="420" alt="BMI Calculator 的桌面版畫面：上方輸入身高體重並顯示 BMI，下方是測量紀錄">

*截圖中的數值與紀錄都是示範資料。*

## 功能

- 計算 BMI（顯示到小數一位），並依世界衛生組織（WHO）的成人標準分類。
- 公制（cm、kg）與英制（ft、in、lb）可隨時切換，切換不會改變結果。
- 接受全形數字與小數逗號，例如 `１７２．５` 和 `172,5`。輸入有誤時會指出是哪一欄、錯在哪裡。
- 使用公制時，身高和體重看起來填反了會提醒，但不影響結果。
- 儲存測量紀錄並加上備註，可搜尋、刪除單筆或全部，也可用 CSV 匯出與匯入。
- 淺色與深色模式，預設跟隨系統設定。

## 開始使用

1. 取得檔案：在 GitHub 專案頁按 **Code → Download ZIP** 並解壓縮，或執行：

   ```
   git clone https://github.com/chenghyang2001/bmi-calculator.git
   ```

2. 用瀏覽器開啟資料夾裡的 `index.html`。`src` 資料夾要和它放在一起，不能只複製 `index.html`。
3. 輸入身高和體重，按 **Calculate**。

各項功能的用法、錯誤訊息的意思與 CSV 格式，請看[操作說明](docs/user-guide.md)。

## 分類標準

| BMI | 畫面顯示 | 意思 |
| --- | --- | --- |
| 小於 18.5 | Underweight | 過輕 |
| 18.5 以上，小於 25 | Normal | 正常 |
| 25 以上，小於 30 | Overweight | 過重 |
| 30 以上 | Obese | 肥胖 |

過重與肥胖的切點和台灣的標準不同：國民健康署的[成人健康體位標準](https://www.hpa.gov.tw/Pages/Detail.aspx?nodeid=542&pid=9737)以 24 為過重、27 為肥胖。例如 BMI 24.5 在這裡是 Normal，依國民健康署的標準則是過重。

WHO 對 [5 至 19 歲](https://www.who.int/news-room/fact-sheets/detail/obesity-and-overweight)另有依年齡與性別判斷的標準，因此這裡的分類不適用。BMI 只是初步參考，不能取代醫療專業人員的評估。

## 隱私

- 計算、儲存、CSV 匯入與匯出都在瀏覽器內完成，網頁不會對外連線。
- 按下 **Save measurement** 才會留下紀錄。紀錄存在這台裝置的這個瀏覽器裡，以明文儲存、沒有加密，使用同一個瀏覽器的人都看得到。
- 要把網頁部署到和其他網頁共用的網域前，請先評估風險：同網域的網頁都讀得到這些紀錄。
- 除了紀錄，瀏覽器只會另外記住你選的淺色或深色模式。

刪除紀錄的方法與其他注意事項，請看操作說明的[資料存在哪裡](docs/user-guide.md#資料存在哪裡)。

## 開發

沒有建置步驟，也不需要安裝套件。執行檢查需要 Node.js，已用 Node 22 驗證：

```
node tools/run-checks.mjs
```

全部通過時，最後一行是 `All checks passed.`，結束代碼是 0。每個 PR 和 `main` 的每次更新，GitHub Actions 都會跑同一支指令。

改到畫面時，另有用 Playwright 開啟瀏覽器的版面檢查，涵蓋桌面、手機與放大文字的情況。它是選用的開發工具，安裝與執行方式寫在 CLAUDE.md。

架構、已確認的行為與開發規則都寫在 [CLAUDE.md](CLAUDE.md)，修改前請先讀。
