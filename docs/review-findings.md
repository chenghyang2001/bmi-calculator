# 審查意見統計與檢查規則

統計本 repo 過去 PR 真實收到的審查意見，把最常見的兩類寫成檢查規則，由 `node tools/run-checks.mjs` 和 CI 執行。

## 結果

截至 2026-12-24 02:06:20 UTC（台灣時間 10:06:20），共 26 個不同的問題：

| 類別 | 次數 | 編號 |
| --- | --- | --- |
| **檢查有漏洞：規則存在，但違規時檢查仍是綠的** | **8** | 3、6、7、8、9、11、23、24 |
| **不受信任的內容原樣輸出到會執行或公開它的地方** | **3** | 14、20、26 |
| 超長或大量輸入耗盡時間、記憶體或堆疊 | 3 | 4、15、18 |
| 紀錄難以復原 | 3 | 16、17、19 |
| 使用者資料外流或殘留 | 2 | 2、13 |
| AI 審查看不到部分變更 | 2 | 21、25 |
| 畫面文字或樣式 | 2 | 1、12 |
| 其他，各 1 次：workflow 設定、CSV 解讀、文件說明 | 3 | 5、10、22 |

第一名明確。**第二名是三類並列 3 次**，取嚴重度較高的一類：「不受信任的內容原樣輸出」有一項中度，另外兩類最高只有低度和資訊。

樣本很小，只有一天內的 16 個 PR，差一兩筆就會改變第二名，不能當成長期趨勢。

## 檢查規則

兩條規則都在 `tests/`，統一檢查指令會自動執行。`tests/violations.test.mjs` 在 repo 的副本裡逐一植入違規，確認指定的測試會失敗。

### 規則一：每個檢查都要有反例（檢查有漏洞，8 次）

每個測試檔至少要在 `tests/violations.test.mjs` 登記一個違規，而且那個違規必須真的讓指定的測試失敗。缺少反例、違規沒被擋下，或因為別的原因才失敗，檢查指令都會以 exit 1 結束。

過去的 8 筆都有對應的反例。

### 規則二：不受信任的內容不可原樣輸出（3 次）

| 輸出的地方 | 檢查 | 過去的案例 |
| --- | --- | --- |
| workflow 的 `${{ }}`，會進入公開紀錄或 shell | 只能用清單裡、PR 作者無法決定內容的運算式 | 20 |
| CI 紀錄裡的檔名 | 先經過 `toPlainText()`，用惡意檔名實測 | 26，這次一併修正 |
| 匯出的 CSV | PR #12 已有測試，這裡加上反例，確認換回當時的寫法會被擋下 | 14 |
| 網頁 | script 不可用 `innerHTML`、`eval` 等把文字變成 HTML 或程式的寫法 | 沒有，屬於預防 |

### 另外補上的防護

這三項是審查時指定要補的，與排名無關。它們本身也屬於第一類。

| 防護 | 檢查 | 編號 |
| --- | --- | --- |
| 亂數測試至少 200 輪，eval 至少 42 題 | `rounds()` 低於 200 輪就丟出錯誤，用在全部三個亂數測試檔；`MIN_QUESTIONS` | 9 |
| 不可載入外部資源 | `tests/external-resources.test.mjs`：HTML 屬性與 CSS `url()` 只接受本地路徑，禁止 `@import`、`iframe` 等 | 8、11 |
| `show_full_output` 必須是 `"false"` | `tests/ai-review.test.mjs` | 24 |

### 加入前後

把反例套用到加入規則前的 `main`（`1dd94a1`），執行當時的整套檢查：40 個反例中有 39 個可以套用，其中 25 個沒被擋下。剩下的 1 個是第 26 筆，當時的程式本來就是那個有問題的寫法。現在 40 個全部會被擋下。

其中標示 PR #18 的反例來自這個 PR 自己的審查。第一版改寫註解解析時，讓兩種原本擋得住的寫法變成通過，審查發現後才修正。這些意見在統計截止後才發表，不列入上面的次數。

### 限制

- 反例只證明列出的寫法會被擋下，不能證明沒有其他繞過方式。每個測試檔只強制一個反例，不保證檔內每項檢查都有。
- 頁面檢查用文字規則，不是真正的 HTML 或 CSS 解析器，也看不到 script 執行時才建立的外部圖片或連線。要從瀏覽器端完整限制，需要 CSP。
- 門檻和清單本身仍可在 PR 裡改掉，所以改到它們的 PR 要由審查者確認理由。
- 有兩類並列第二但沒有寫成新規則。超長輸入的兩個低度問題已有測試；紀錄難以復原是功能與文件建議，沒有可以自動判定的違規。

## 計算方法

- **範圍**：PR #1 到 #16 的 review、逐行留言和一般留言。共 1 則 review、0 則逐行留言、30 則一般留言。其中 24 則一般留言是安全或隱私審查，加上 1 則 review，共 25 則審查。其餘 6 則是作者自己的說明或 PR 比較，不列入。
- **沒有審查意見的 PR**：截止時 #1 到 #4、#8、#16 沒有審查（#16 的審查在截止後才發表，不列入）；#13 審過，沒有發現。
- **算一筆的條件**：審查者要求或建議修改，或列入編號的發現、建議、提醒。
- **不算**：審查者明確寫「不需修改」或「不影響結論」，也沒有要求修改的補充說明；「沒有查到的部分」；重審時確認已修正的舊問題。
- **重複**：同一 PR 裡同一個問題只算一次，不論幾位審查者提到或重審幾次。有兩筆是安全與隱私審查都提到（16、20），所以提及次數是 28。不同 PR 的相似問題分開算。
- **分類**：每筆只歸一類，看問題的原因，不看嚴重度。類別是讀完全部意見後才歸納的，由一位 Claude 人工判斷，沒有第二人複核。
- **審查者**：安全與隱私審查由獨立的 Claude 討論串撰寫，都用同一個 GitHub 帳號發表，不是多位真人的意見。

換一種算法，結果會不同：

- 把「不需修改」的補充說明也算進去，「使用者資料外流或殘留」會再多至少 4 筆（PR #9 隱藏的舊結果仍在 DOM、PR #10 `file://` 下 localStorage 的隔離、PR #12 紀錄以明文儲存、PR #12 匯出檔不會隨 Delete all 刪除），變成 6 筆以上並升為第二名。沒有採用，因為審查者已判定不必修改，沒有可以檢查的違規。這一類需要修正的兩項（2、13）都已有測試。
- 第 7 筆是第 3 筆修正後剩下的其他寫法，第 11 筆審查者也說和第 8 筆同類。各自合併的話，第一類是 6 筆，仍是第一名。
- 第 10 筆也提到正規化後的文字不可直接輸出，主要問題是逗號的解讀，所以另歸一類。改歸第二類的話，那一類是 4 筆，單獨第二。

重新抓取原始資料：

```
gh api "repos/chenghyang2001/bmi-calculator/issues/comments?per_page=100"
gh api "repos/chenghyang2001/bmi-calculator/pulls/comments?per_page=100"
gh api "repos/chenghyang2001/bmi-calculator/pulls/<編號>/reviews?per_page=100"
```

## 每一筆意見

嚴重度照審查者所寫，沒有標示的寫「—」。

| # | PR | 嚴重度 | 問題 | 類別 | 來源 |
| --- | --- | --- | --- | --- | --- |
| 1 | #5 | — | 錯誤訊息改成紅色 `#c0392b` | 文字或樣式 | [review](https://github.com/chenghyang2001/bmi-calculator/pull/5#pullrequestreview-6486724773) |
| 2 | #6 | 中 | script 載入前送出表單，身高體重會進到網址 | 使用者資料 | [隱私](https://github.com/chenghyang2001/bmi-calculator/pull/6#issuecomment-8015936226) |
| 3 | #6 | 低 | 本地 script 檢查可用 `src=" https://…"`、`<script/src=…>` 繞過 | 檢查有漏洞 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/6#issuecomment-8015938583) |
| 4 | #6 | 低 | 數字的正規表示式遇到超長輸入會卡住頁面 | 超長輸入 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/6#issuecomment-8015938583) |
| 5 | #6 | 低 | `actions/checkout` 沒有固定 SHA，並保留憑證 | workflow 設定 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/6#issuecomment-8015938583) |
| 6 | #6 | 資訊 | `tests/` 子資料夾的測試不會執行，也不提示 | 檢查有漏洞 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/6#issuecomment-8015938583) |
| 7 | #6 | 資訊 | `<!--><script …>` 與 `"/name=` 仍可避開頁面檢查 | 檢查有漏洞 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/6#issuecomment-8016004043) |
| 8 | #6 | 資訊 | 檢查不涵蓋圖片等 script 以外的外部資源 | 檢查有漏洞 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/6#issuecomment-8016004043) |
| 9 | #7 | 資訊 | 「至少 200 輪」與 eval 題數沒有程式強制 | 檢查有漏洞 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/7#issuecomment-8016120835) |
| 10 | #9 | 資訊 | CSV 匯入要先解析欄位，才能把逗號當小數點 | CSV 解讀 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/9#issuecomment-8016231957) |
| 11 | #10 | 資訊 | 檢查不涵蓋 CSS 的 `@import` 與外部 `url()` | 檢查有漏洞 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/10#issuecomment-8016377779) |
| 12 | #11 | — | 英尺欄輸入 400 位數時，錯誤訊息不準確 | 文字或樣式 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/11#issuecomment-8016508831) |
| 13 | #12 | 中 | Reset 後，未儲存的備註會重新出現 | 使用者資料 | [隱私](https://github.com/chenghyang2001/bmi-calculator/pull/12#issuecomment-8016581290) |
| 14 | #12 | 中 | CSV 匯出的公式防護可用雙引號繞過 | 不受信任內容輸出 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/12#issuecomment-8016624657) |
| 15 | #12 | 低 | 小檔案可以耗用大量記憶體，沒有列數上限 | 超長輸入 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/12#issuecomment-8016624657) |
| 16 | #12 | 資訊 | 匯入無法復原，也沒有單筆刪除 | 紀錄復原 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/12#issuecomment-8016624657)、[隱私](https://github.com/chenghyang2001/bmi-calculator/pull/12#issuecomment-8016581290) |
| 17 | #12 | 資訊 | 超過 100,000 筆時，匯出檔無法整份匯回 | 紀錄復原 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/12#issuecomment-8016740628) |
| 18 | #12 | 資訊 | 還原公式的規則遇到極長欄位會丟出例外 | 超長輸入 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/12#issuecomment-8016740628) |
| 19 | #14 | 資訊 | 文件應提醒編輯前保留原始匯出檔 | 紀錄復原 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/14#issuecomment-8016836650) |
| 20 | #15 | 低 | 模型輸出的原文經由 `env` 印在公開紀錄 | 不受信任內容輸出 | [隱私](https://github.com/chenghyang2001/bmi-calculator/pull/15#issuecomment-8016854531)、[安全](https://github.com/chenghyang2001/bmi-calculator/pull/15#issuecomment-8016877796) |
| 21 | #15 | 低 | PR 可用 `.gitattributes` 隱藏變更 | 審查看不到 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/15#issuecomment-8016877796) |
| 22 | #15 | 資訊 | 文件應說明內容會送到 Anthropic | 文件說明 | [隱私](https://github.com/chenghyang2001/bmi-calculator/pull/15#issuecomment-8016854531) |
| 23 | #15 | 資訊 | 判定步驟被刪除或加 `\|\| true` 時，測試仍通過 | 檢查有漏洞 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/15#issuecomment-8016877796) |
| 24 | #15 | 低 | `show_full_output` 改成 `"true"` 時，測試仍通過 | 檢查有漏洞 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/15#issuecomment-8016990178) |
| 25 | #15 | 資訊 | 副檔名是圖片或字型的二進位檔不會被擋 | 審查看不到 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/15#issuecomment-8016990178) |
| 26 | #15 | 資訊 | `--stat` 把 PR 的檔名原樣印在公開紀錄 | 不受信任內容輸出 | [安全](https://github.com/chenghyang2001/bmi-calculator/pull/15#issuecomment-8016990178) |
