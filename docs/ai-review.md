# PR 流水線與 AI 審查

每個 PR 會跑三個各自獨立的 workflow，其中一個失敗不會影響另外兩個：

| Workflow | 檔案 | 做什麼 |
| --- | --- | --- |
| Test | `.github/workflows/check.yml` | `node tools/run-checks.mjs`，推到 `main` 時也會跑 |
| 安全審查 | `.github/workflows/security-review.yml` | 用 `anthropics/claude-code-action` 審查安全 |
| 隱私審查 | `.github/workflows/privacy-review.yml` | 用 `anthropics/claude-code-action` 審查隱私 |

兩個審查只差在審查重點，共用的步驟寫在 `ai-review.yml`：`tools/ai-review-diff.mjs` 產生要審查的變更，`tools/ai-review-verdict.mjs` 判定結果。

## 怎麼看結果

每個審查在 PR 的檢查列表有兩列，只有第二列才是審查結果：

| 情況 | 前置檢查（不是審查結果） | 審查結論（Skipped＝略過，未審查） |
| --- | --- | --- |
| 沒有 secret，或 PR 來自 fork | 綠色，附「略過，未審查」警告 | 灰色 Skipped，**沒有審查** |
| 審查通過 | 綠色 | 綠色 |
| 有 high 或 medium 發現，或審查者判定不通過 | 綠色 | 紅色 |
| 審查出錯、逾時、沒有輸出、格式不對或前後矛盾 | 綠色 | 紅色 |

- 「審查結論（Skipped＝略過，未審查）」是固定的 job 名稱，審查通過時也這樣顯示。要看狀態，不能只看名稱。
- Actions 頁的執行列表看的是整個 workflow：審查被略過時，那裡仍會打綠勾，因為前置檢查成功了。請以 PR 的檢查列表或執行頁的摘要為準。
- GitHub 把 Skipped 當成不擋合併。就算把「審查結論」設為必要檢查，沒有 secret 時也擋不住，仍需要獨立審查。
- 發現寫在執行頁的摘要，不會留言在 PR，這樣 workflow 就不需要寫入權限。

## 設定 secret

只能由 repo 擁有者做，需要 Claude 付費訂閱：

1. 在自己的電腦執行 `claude setup-token`，在瀏覽器同意後，複製終端機顯示的 token。它的效期是一年。
2. 開啟 repo 的 Settings → Secrets and variables → Actions → New repository secret。
3. Name 填 `CLAUDE_CODE_OAUTH_TOKEN`，Secret 貼上 token，按 Add secret。
4. 到任一個開著的 PR 重跑「安全審查」與「隱私審查」（Re-run all jobs），確認出現「審查結論」。

token 只貼在第 3 步的欄位，不要放進程式碼、PR 或聊天。不要改用 `ANTHROPIC_API_KEY`，測試會擋掉。審查用量算在該 Claude 帳號的訂閱額度。

## 實際執行紀錄

repo 已設定 `CLAUDE_CODE_OAUTH_TOKEN`。有 secret 的第一次審查在 2026-12-24（台灣時間 11:00）執行，對象是 [PR #19](https://github.com/chenghyang2001/bmi-calculator/pull/19) 的 `fce2ed8`：

| 審查 | 結論 | 發現 | Claude 執行時間 | 回合數 | 紀錄裡的費用 |
| --- | --- | --- | --- | --- | --- |
| [安全審查](https://github.com/chenghyang2001/bmi-calculator/actions/runs/51495132714) | 通過 | 0 | 6.7 秒 | 3 | 0.07 美元 |
| [隱私審查](https://github.com/chenghyang2001/bmi-calculator/actions/runs/51495132745) | 通過 | 0 | 11.3 秒 | 5 | 0.11 美元 |

- 主要模型是 `claude-sonnet-5-5`，由 action 的預設值決定，workflow 沒有指定。
- 這是第 2 次嘗試（attempt 2）。同一個 commit 的第 1 次嘗試還沒有 secret，「審查結論」是 Skipped。
- 重跑時 PR #19 已經合併（10:57），所以這次審查沒有參與合併的決定。合併依據是獨立討論串在 PR 上的安全與隱私審查留言。
- 「已讀完整份 diff」是模型的自述，公開紀錄看不出它讀了哪些檔案。安全審查的摘要有一處錯誤：它說 `tools/health-check.mjs` 用了 `execFileSync`，實際上只有測試檔用到。
- 結果只在執行頁，PR 上沒有 AI 審查的留言，也沒有上傳 artifact，和設計一致。
- 已檢查兩個「審查結論」job 的公開紀錄：token 顯示為 `***`，完整對話沒有公開，也沒有找到 email 或常見格式的 token。

所以 AI 審查目前只當輔助，不取代獨立審查。

還沒有在 GitHub 上實際發生過的情況：審查判定不通過、審查出錯或逾時、來自 fork 的 PR。「不通過會擋下」目前只有 `tests/ai-review.test.mjs` 驗證判定規則，沒有真實執行的紀錄。

## 安全設計

PR 的內容一律當成不受信任的輸入。

- 用 `pull_request` 而不是 `pull_request_target`，所以 fork 的 PR 拿不到 secret，結果是「略過，未審查」。
- 權限只有 `contents: read`。用 job 自己的唯讀 token，不安裝 GitHub App，也不需要 `id-token`。
- Claude 只有 Read、Grep、Glob 三個工具，並以 `--restricted` 限制在 checkout 目錄內：不能執行指令、寫檔或連網，也不載入 PR 帶來的設定。審查期間不執行 PR 的程式。
- action 固定到 commit SHA，完整對話不寫進公開的執行紀錄。
- 產生變更內容時不採用 PR 自己的 `.gitattributes`，避免變更被標成不顯示。圖片與字型以外的二進位變更看不到內容，直接判為不通過。
- 審查結果以檔案路徑傳遞，不放進環境變數，因為 GitHub 會把環境變數印在公開紀錄。顯示前會移除控制字元、workflow 指令寫法、email 與常見格式的 token，並放在程式碼區塊裡。
- 設定 secret 後，PR 的變更和 Claude 讀取的 repo 檔案會送到 Anthropic 處理。這些內容在公開 repo 本來就看得到；如果 repo 改成私人，要重新考慮。網頁使用者的身高、體重與紀錄不會進到這個流程。
- PR 的檔名印進紀錄前，也會先移除 workflow 指令寫法。

`tests/ai-review.test.mjs` 會檢查判定規則、變更是否完整，以及 SHA、權限、觸發事件、步驟順序、工具清單、完整對話沒有公開，和 `${{ }}` 只用清單裡的運算式。

## 限制

- prompt injection 只能降低，不能根除。PR 裡的文字仍可能誤導審查者給出通過，所以綠燈是輔助，不是保證。
- `pull_request` 用的是 PR 版本的 workflow。能推分支到這個 repo 的人可以在自己的 PR 改掉審查規則，也能取得 secret。改到 `.github/` 或 `tools/ai-review-*.mjs` 的 PR 要另外由人或獨立討論串審查。
- 綠燈只代表這次沒有發現 high 或 medium 問題。目前實際跑過的案例還少，見「實際執行紀錄」。
