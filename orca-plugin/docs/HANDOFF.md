# Orca Plugin 開發交接

## 目前狀態

Phase 0–7 已完成。安全、Windows 相容性、長時間運行、WPF／Bridge 0.1.1／Orca 並行回歸與 Local Plugin ZIP 解壓重裝均已通過。最新交付為 AI Usage Monitor 0.1.4 Windows x64 ZIP，套件識別為 `local.ai-usage-monitor`。

Worker 已註冊 Claude 歷史額度、Codex、Antigravity 和 Copilot。正式側欄顯示剩餘額度、重置倒數、來源狀態及最後更新時間，也提供監控設定。Phase 1 的合成程序診斷仍可用開發指令執行。

| 基準 | 版本 |
| --- | --- |
| WPF 0.1.4 基準 | `1806a02716013d157e8275755f759ea852e166c5`（`v0.1.4`） |
| Orca 上游 | `v1.4.287`，`2b532cbb78828706c43415fb5052adddca152c19`。 [發行版](https://github.com/stablyai/orca/releases/tag/v1.4.287) · [Commit](https://github.com/stablyai/orca/commit/2b532cbb78828706c43415fb5052adddca152c19) |
| 本機驗證工具 | Windows x64，.NET SDK `10.0.404`，Node.js `v24.14.0`，Visual Studio 18 Community 的 x64 工具鏈 |
| 實機 Orca Worker | Orca Desktop `1.4.287`，Worker 回報 Node `24.22.3`、`win32/x64` |

## 發行交接

桌面版使用 `v<版本>`，Orca 外掛使用 `orca-v<版本>`，Bridge 獨立發行時使用 `bridge-v<版本>`。各項目依自己的交付變更升版。 [版號規則](../../README.md#發行與版號)

| 發行項目 | Tag | GitHub Release 標題 | 下載附件 |
| --- | --- | --- | --- |
| 桌面版 0.1.4 | `v0.1.4` | [Windows Desktop 0.1.4](https://github.com/Eddie876/ai-usage-monitor/releases/tag/v0.1.4) | `AI-Usage-Monitor-v0.1.4-win-x64.zip`、`ai-usage-widget-copilot-bridge.vsix` |
| Orca 外掛 0.1.3 | `orca-v0.1.3` | [Orca Plugin 0.1.3](https://github.com/Eddie876/ai-usage-monitor/releases/tag/orca-v0.1.3) | `ai-usage-monitor-orca-0.1.3-win-x64.zip` |
| Orca 外掛 0.1.4 | `orca-v0.1.4` | [Orca Plugin 0.1.4](https://github.com/Eddie876/ai-usage-monitor/releases/tag/orca-v0.1.4) | `ai-usage-monitor-orca-0.1.4-win-x64.zip` |

桌面版 Release 已改用表列標題，仍是 GitHub 的 `Latest`。Orca 0.1.3 已正式發布，遠端 annotated tag `orca-v0.1.3` 指向已驗收的 `e0f3c4f`。GitHub 上的 Orca ZIP 與驗收套件 SHA-256 一致。 [桌面版最新版](https://github.com/Eddie876/ai-usage-monitor/releases/latest)

1. 核對 `orca-plugin.json`、`package.json`、`package-lock.json` 的根版號、tag 後綴和 ZIP 檔名一致。封裝腳本從 manifest 取得 ZIP 版號。
2. 發布 Orca 新版時，選用對應的 `orca-v<版本>`，附上已驗收的 Windows x64 ZIP 與 SHA-256。發行說明列出已驗證的 Orca Desktop 版本，以及啟用 GitHub Copilot 所需的 Bridge。
3. 發布 Orca Release 時將 `make_latest` 設為 `false`，保留桌面版的下載入口。 [GitHub Releases 設定](https://docs.github.com/en/rest/releases/releases#create-a-release)

## Phase 7 ZIP 封裝與解壓重裝

### 0.1.4 Windows x64 交付

Orca 回報 Claude 被限流時，若仍附最後一次取得的額度，側欄改用該額度與重置時間，不再退回較舊的 Claude Desktop 紀錄。沒有額度時仍顯示限流提示。

ZIP 大小為 127,730 位元組，SHA-256 為 `56fb38cc0caeeb98e5304ac8fe89d8484af0c68205aa6bd62df321877f87b488`。 [下載 0.1.4 ZIP](https://github.com/Eddie876/ai-usage-monitor/releases/download/orca-v0.1.4/ai-usage-monitor-orca-0.1.4-win-x64.zip)

- `native/process-runner.cpp` 自 0.1.3 未變更，`process-runner.exe` 沿用 0.1.3 已驗收的建置產物（SHA-256 前綴 `aeb964bcb2ebe7d6`）。封裝檔案清單與 `scripts/build.mjs` 相同，共 28 個檔案。
- 新解壓目錄在 Orca Desktop 執行 `orca plugin validate` 和 `orca plugin check` 均通過。`orca-claude` 測試與 typecheck 通過。

### 0.1.3 Windows x64 交付

ZIP 大小為 127,447 位元組，SHA-256 為 `12bb148570cbab3350e4faaaa2e769913642a80a4fd51024ccda0076a7d2bcc6`。從 `orca-plugin/` 執行 `npm run package` 可產生同名 ZIP。 [下載 0.1.3 ZIP](https://github.com/Eddie876/ai-usage-monitor/releases/download/orca-v0.1.3/ai-usage-monitor-orca-0.1.3-win-x64.zip) · [安裝說明](../INSTALL.md)

- ZIP 的 28 個檔案解壓後，逐一與原始碼、Windows x64 建置產物及本機 Orca 正式安裝檔案比對 SHA-256，全部一致。封裝含三種實心進度條的填色素材。
- 在 Orca Desktop 1.4.287 對全新解壓目錄執行 `orca plugin validate` 和 `orca plugin check`，manifest 與淺色、深色、手動更新、停用來源四個面板情境均通過。Orca SDK 與基準測試共 42 項通過。
- 本機正式安裝已驗證白色剩餘額度文字、綠黃紅實心進度條及 Claude Team／Codex Plus 方案名稱。Claude 即時額度透過 Orca 取得目前時段與每週視窗。原監控設定已保留。

### 0.1.2 Claude 額度

Claude 外掛已改用 Orca Desktop 隨附 CLI 的 `account list --json`，並優先顯示 Orca 回傳的目前時段、每週及 Fable 額度。顯示時間沿用 Orca 回報值。Orca 尚無可用額度時才回退到 Claude Desktop 紀錄，側欄會標示來源。 [CLI 來源與相容性](ARCHITECTURE.md#來源與並行使用)

0.1.2 已在 Windows x64、Orca 1.4.287 解壓並正式安裝。初次驗收時 Orca 回報 `missing-credentials`，Worker 正確回退為本機紀錄。連接 Claude Team 帳號後，確認 Orca CLI 與外掛實機 Worker 都取得目前時段和每週額度。 [0.1.2 ZIP](../dist/ai-usage-monitor-orca-0.1.2-win-x64.zip)

### 0.1.0 封裝基準

2026-12-03 在 Windows x64、Orca Desktop 1.4.287 完成 0.1.0 本機交付。ZIP 大小為 123,434 位元組，SHA-256 為 `3ae1699fa3ce97e4947af1bc6f81f2a9223e95ac16a7e13a01c5adb4fcbb634d`。 [Local Plugin ZIP](../dist/ai-usage-monitor-orca-0.1.0-win-x64.zip)

在 `orca-plugin/` 執行 `npm run package` 可重建 ZIP。根目錄含 manifest、TypeScript Worker、TSX 側欄及 `native/process-runner.exe`。隨附的 [安裝與除錯說明](../INSTALL.md) 涵蓋 Orca 開發目錄、權限和各來源的前置條件。WPF 與 VS Code Bridge 各自沿原流程安裝。

| 驗收 | 結果 |
| --- | --- |
| 封裝和解壓 | ZIP 含 24 個檔案，解壓後逐一與建置產物比對 SHA-256，全部一致。Win32 執行器經 PE 標頭確認為 AMD64。以含空格的獨立資料夾驗收。 |
| 靜態與基準 | 對解壓目錄執行 `orca plugin validate` 及 `orca plugin check`，manifest 與三個側欄情境均通過。Node 34 項、Orca SDK 共 36 項、.NET 設定及 Provider 檢查、Bridge 5 項均通過。WPF Release 建置零警告、零錯誤。 |
| 解壓重裝與執行 | 移除原開發目錄，經 Orca 的本機開發目錄審核載入解壓目錄。解壓版 Worker 的 6 項診斷全數通過，正式側欄實拍確認渲染成功，Codex 取得兩個新額度視窗。Worker 重啟後讀回設定和快取。 |
| 卸載與復原 | 核對 Windows 執行器及合成父子程序的執行路徑為解壓目錄。卸載後約 0.74 秒內確認三個程序均已結束。還原原開發目錄及側欄後，六個監控設定和 Antigravity 快照均與驗收前一致。 |

## Phase 6 回歸驗收

驗證日期為 2026-12-03。實機基準為 Windows x64、Orca Desktop 1.4.287、WPF 0.1.4、Node.js 24.14.0 與 .NET SDK 10.0.404。Orca Worker 回報 Node 24.22.3。

| 項目 | 結果 |
| --- | --- |
| 安全與輸入限制 | 實機 Worker 的檔案、HTTPS、雙向 stdio、stderr 上限、合成 CurrentUser DPAPI、逾時清理 6 項全數通過。已建置的 Windows 執行器經合成 CLI 驗證掛住逾時、提前退出、256 KiB stdout、64 KiB stderr、64 KiB JSONL 單行、固定 stdio 參數及執行檔名稱限制。未允許的合成環境變數未傳入 CLI，原始輸出未進入額度快照或 Provider 錯誤。實機 Worker 拒絕未宣告的設定鍵。 |
| 相容性 | Plugin 建置、官方 Orca SDK 的來源和測試型別檢查、套件 manifest 與側欄渲染均通過。Node 34 項、Orca SDK 共 36 項、Bridge 5 項與 .NET 設定及 Provider 檢查全數通過。WPF Release 建置零警告、零錯誤。官方 Codex CLI 0.172.0 實機回報兩個視窗。另以 Windows 套件 API 找到 Codex Desktop MSIX 26.1120.6357.0，從獨立 Node 指定該 binary，透過已建置的 Plugin 執行器直接取得兩個視窗，耗時約 0.76 秒。本機 Antigravity CLI 為 1.5.22，額度查詢由專屬按鈕觸發。 |
| 長時間實機運行 | 16:30–16:40 保持正式側欄可見，每約 15 秒取樣。Worker 維持同一程序，工作集 143.8–145.2 MiB，handle 數 236–247，末次為 236。Codex 持續約每分鐘更新，另包含並行驗證的手動刷新。Antigravity 觀測時間維持原值，結束時執行器數為零。 |
| 排程壓力 | 用虛擬時鐘推進 24 小時，每小時顯示 55 分鐘、隱藏 5 分鐘，每分鐘同步再按 10 次更新。Claude、Codex、Copilot 各執行 1,320 次，Antigravity 為 0 次。快取維持三筆，卸載排程後停止刷新。 |
| 程序生命週期 | 從實機 Worker 啟動合成兩層程序樹，先核對 Worker、執行器和父子程序的歸屬。分別強制停止 Worker、停用及卸載 Plugin，三個測試程序在約 17、362、379 毫秒內全部消失。重新載入原開發目錄後，六個設定與 Antigravity 快照時間均與驗證前一致。 |
| WPF／Orca／Bridge 實機並行 | 讓暫存宿主以原有 WPF 視窗與系統匣事件執行，VS Code 保持運作。同一輪的 Codex 回應分別在 16:34:53.223（Orca）與 16:34:53.519（WPF）完成，各取得兩個視窗。Windows 拒絕程序啟動事件訂閱，此次證據涵蓋應用程式查詢重疊，兩個子程序同時存活未取證。WPF 和 Orca 讀到同一筆 Copilot v1 觀測時間。切換 Orca Copilot 開關及刷新時，共用輸出檔的雜湊保持一致，WPF 設定也未被建立或改寫。 |
| 本機 Bridge 0.1.0 | WPF 系統匣切換成功落盤為 `copilot: false`，WPF 移除 Copilot 卡片讀值。當時已安裝且正在使用的 Bridge 0.1.0 仍在暫停期間寫入一筆新快照。它沒有讀取 WPF 開關的實作。測試結束後，Orca Copilot 開關與 WPF 原本沒有設定檔的狀態均已還原。 |
| 儲存庫 Bridge 0.1.1 | 用 WPF 實際的設定寫入器和 Copilot 讀取器、此版 Bridge 程式及 Plugin Adapter，以隔離檔案及合成 VS Code／GitHub 回應完成並行回歸。WPF 暫停後不再取得授權狀態或查詢額度，暫停前送出的晚到回應也未改寫檔案。Plugin 繼續讀取共用快照，超過五分鐘顯示過期。WPF 恢復後，Bridge 沿用既有連線，兩端讀到同一筆新快照。Plugin 前後讀取的共用檔內容一致，額度快照不含帳號標籤。 |
| Bridge 0.1.1 本機升級 | VS Code 1.146.0 x64 透過本機 VSIX 安裝 0.1.1，安裝後的 Bridge 程式與儲存庫同檔雜湊一致。安裝後首次並行測試發現，未重載的舊版 Extension Host 仍在暫停期間寫入。重載 `ai-usage-monitor` 與 `momentum` 視窗後，確認舊 Host 正常退出及新版 Bridge 啟用。 |
| Bridge 0.1.1 實機並行 | 重載後保持兩個 VS Code 視窗、WPF 0.1.4 實際視窗與 Orca 側欄運作。WPF 和 Orca 各取得兩個 Codex 額度視窗，並讀到同一筆 20:51:35.564 的 Copilot 快照。透過 WPF 系統匣事件暫停 286 秒，跨過多輪 Bridge 排程，共用檔雜湊、寫入時間及觀測時間均維持原值，WPF 暫停設定也未被改寫。快照達 304 秒時，Orca Worker 回報過期，側欄實拍確認顯示「資料過期」。恢復 WPF 監控後，Bridge 沿用現有 GitHub 授權，約 38 秒由排程寫入 20:57:17.672 的新快照，WPF 與 Orca 均讀到同一筆新資料。驗收後已還原 Orca 的 Copilot 開關與 WPF 原先的設定檔狀態。上述時間使用 Windows 本機時區 UTC+8。 |

在已裝 Bridge 0.1.1 的 VS Code 中重載所有仍在執行舊版 Bridge 的視窗。保持 WPF 與 Orca 側欄開啟，從 WPF 系統匣關閉 GitHub Copilot。跨一輪 60 秒 Bridge 排程比對共用檔的觀測時間與雜湊，快照超過五分鐘後確認 Plugin 顯示過期。重新開啟 WPF 的 GitHub Copilot，等下一輪排程，核對 WPF 和 Plugin 都讀到新時間。驗收後還原兩端的監控開關。

## Phase 5 側欄與刷新

- [正式側欄](../src/panel.tsx) 使用 Orca components UI。每個來源各自顯示可用的方案、歷史或過期狀態、讀取錯誤及觀測時間。文本和進度條用同一個剩餘百分比，無上限單獨標示，重置時間缺失時顯示未知。監控設定以 Orca 自有儲存保存六個開關。
- [刷新排程](../src/refresh-schedule.ts) 從 Orca 的 `PanelContext.visible` 判斷是否執行。首次可見時更新，其後每 60 秒刷新啟用的自動來源。全域按鈕共用同一筆進行中的請求。側欄隱藏時中止自動請求，卸載即清除計時器。Antigravity 經自己卡片右上角的按鈕刷新。
- Windows 1.4.287 實機已在 260 px 窄欄擷取深色畫面。Orca SDK 合成測試覆蓋深色、淺色和兩個按鈕的獨立路由。使用者指定的一次正式側欄 Antigravity 更新透過 Windows 無障礙按鈕完成，Worker 收到四個額度視窗。
- 實機按全域更新後，Codex 於 60 秒後再次自動刷新。收起右側欄 65 秒期間，Codex 快照保持原值，重新展開後即恢復查詢。全域、週期、收起和展開過程中，Antigravity 快照都沒有改變。
- 實機切換 Antigravity Claude／GPT 顯示偏好後，側欄的對應群組隨之隱藏。關閉 Copilot 監控時，Worker 回報 `disabled`。驗收後兩個開關都還原，過程中 Antigravity 快照保持原值。
- `npm run build`、官方 SDK 型別檢查及 `npm test` 通過。`npm test` 有 34 項，`orca plugin test .` 另執行兩項 Orca SDK 側欄測試，合計 36 項。WPF、.NET 與 Bridge 回歸通過。

```powershell
orca plugin test .
orca plugin check ./dist/plugin --json
orca plugin shot local.ai-usage-monitor --panel usage --width 260 --out ./dist/phase5-live-narrow.png --json
```

## Phase 4 實作與 Windows 驗證

- [Claude Adapter](../src/providers/claude.ts) 沿用 WPF 的 Roaming、`Claude-Data` 與 MSIX 候選路徑，以修改時間挑選最新歷史檔。只讀 `plan-usage-history.json`，上限 4 MiB。從最新樣本提取 `fh` 和 `sd` 已用百分比，快照標示 `history`，方案與重置時間保留未知。樣本超過 30 分鐘標示為過期。 [WPF 歷史來源](../../UsageSources.cs)
- 可辨識的組織標記只在 Adapter 內比較。若檔內較新的組織標記和額度樣本不相符，或同一 Worker 已見到組織變更且新樣本沒有有效額度，會回報 `identity-changed`，用量服務會清除舊快照。歷史檔沒有足夠的組織標記時，快照依然以未經服務端核對的歷史資料呈現。組織識別碼不寫入快取或傳給側欄。
- Windows x64 的 Orca 1.4.287 Worker 從實際 `Claude-Data` 讀到兩個額度視窗，當時快照為 `stale`，方案與重置時間皆為空。Orca 重啟後成功讀回快照，六個原有設定仍為開啟，無 Win32 執行器殘留。實機驗收只觸發 Claude 讀檔，Antigravity 快照保持原值。
- `npm run build`、官方 Orca SDK 型別檢查與 `npm test` 通過。29 項測試含五項新的 Claude 測試，涵蓋三種目錄、最新樣本、缺檔、取消、大小及格式限制、組織切換和過期。WPF、.NET 檢查及 Bridge 的五項測試也通過。

## Phase 3 實作與 Windows 驗證

| 來源 | 實作與實機結果 |
| --- | --- |
| Codex | 官方 `app-server` 經雙向 stdio 完成 `initialize`、`initialized`、`account/rateLimits/read`。相容 `rateLimitsByLimitId.codex` 與舊 `rateLimits`。Windows Orca Worker 透過已安裝的官方執行檔取得兩個額度視窗。Windows 套件 API 也找到了本機 Desktop MSIX，該 binary 直接啟動及 stdio `initialize` 均通過。若可執行檔均不可用，回報 `unavailable`。 [Adapter](../src/providers/codex.ts) · [官方協定](https://learn.chatgpt.com/docs/app-server) |
| Antigravity | 只有 `usage.refreshAntigravity` 會找 `agy.exe`、檢查版本至少 `1.1.11` 並執行官方 `/usage`。版本和額度共用 25 秒期限。實機全域刷新後 Antigravity 仍無資料。使用者明確指定的一次手動查詢取得四個額度視窗，該次驗收未重試。 [Adapter](../src/providers/antigravity.ts) · [Google CLI 文件](https://antigravity.google/docs/cli/headless/) |
| Copilot | 唯讀 Bridge v1 檔案，最多 64 KiB。沿用五分鐘過期判定、無上限與已知方案標籤。只驗證 Bridge 帳號欄位，快照不存帳號標籤。明確斷線或登入變更會清除舊快照。實機透過既有 Bridge 檔案讀到一個額度視窗。 [Adapter](../src/providers/copilot.ts) · [Bridge](../../vscode-copilot-bridge/extension.js) |

- CLI 由同一個 Windows Job Object 執行器啟動，使用絕對 `.exe` 路徑和固定參數。控制管線以零長度訊框關閉 Provider stdin，Worker 控制管線則保持開啟以監看中止。CLI stdout 上限 256 KiB、stderr 上限 64 KiB，Codex 單行上限 64 KiB。完成、逾時、取消或 Worker 結束時回收程序樹。實機 Worker 重啟後三個快照都成功讀回，檢查確認當次 Win32 執行器均已退出。
- `npm run build`、Orca SDK 型別檢查與 `npm test` 通過。24 項包括獨立 stdin EOF、程序清理、JSONL 交握、兩代 Codex Schema、Antigravity 版本門檻及 Copilot 唯讀與尺寸限制。WPF、.NET 檢查和 Bridge 的 5 項測試也重跑通過。

下列指令可從 `orca-plugin/` 手動執行。第二行會刷新 Codex 並讀取 Copilot Bridge，第三行會以目前登入的 Google 帳號執行一次官方 Antigravity 額度查詢。

```powershell
orca plugin dev request ./dist/plugin usage.status --json
orca plugin dev request ./dist/plugin usage.refreshAutomatic --json
orca plugin dev request ./dist/plugin usage.refreshAntigravity --json
```

## Phase 2 實作與驗證

- Adapter 實作 [UsageProvider](../src/provider.ts)，回傳 [UsageSnapshot](../src/usage.ts)。百分比統一為已使用，無上限以獨立類型表示。觀測與重置時間使用 Unix 毫秒，無重置時間填 `null`。Adapter 應在 `AbortSignal` 取消後及時完成清理。若發現登出或身分變更，使用 `UsageProviderError('signed-out')` 或 `UsageProviderError('identity-changed')` 讓服務清除舊快照。
- [UsageService](../src/usage-service.ts) 每來源只允許一筆查詢，支援個別停用及 Worker 停止時的取消。同時等待同一查詢的呼叫各自可取消。逾時後立即回報狀態，來源在原 Adapter 完成收尾前維持單筆執行。一般來源上限 30 秒，Antigravity 25 秒且只走專屬請求。
- [快取](../src/cache.ts) 使用 Orca 自有儲存的 `usage-cache:v1:<providerId>`，每筆只存正規化快照及固定錯誤碼。讀取會驗證格式，單筆資料損壞不會阻止其他來源。失敗時保留有效快照並標示為過期，登出及身分變更則清除。儲存暫時失效時保留當次 Worker 記憶體狀態。
- [設定](../src/settings.ts) 包含 `claude`、`codex`、`antigravity`、`copilot`、`claudeFable`、`antigravityClaudeGpt` 六個獨立布林值，預設皆為開啟。設定由 Orca 自有空間保存。現有診斷設定與 WPF 的 `sources.json` 在用量設定介面之外。
- `npm run build`、官方 Orca SDK 型別檢查和 `npm test` 均通過。16 項測試包含 12 項核心測試與 4 項 Windows 程序回歸。WPF、.NET 既有檢查和 Bridge 的 5 項測試已重跑通過。
- Orca 1.4.287 實機確認 Worker 可讀四個來源的狀態及六個預設值，驗證停用 Copilot 和修改 Fable 偏好跨 Worker 重啟持久化。測試後還原原設定。兩條刷新路徑在 Adapter 清單為空時未產生快照，未宣告的設定寫入回報 `invalid_params`，Phase 1 的 6 項 Worker 檢查也重跑通過。

## Phase 1 實機結果

| 檢查 | 結果 |
| --- | --- |
| 本機安裝與面板 | Manifest 驗證通過，依官方開發目錄審核流程啟用。在實際 Windows 右側欄擷取畫面，面板完成繪製、顯示 `6 / 6 checks passed` 且無渲染錯誤。透過 Windows UI Automation 按下檢查按鈕，確認新回應反映剛變更的診斷顯示設定。 |
| 實際 Worker | 讀取套件內合成檔、無憑證 HTTPS HEAD、雙向 stdio、64 KiB stderr 上限、CurrentUser DPAPI 合成往返，以及逾時後終止兩層測試程序，六項全數通過。 |
| 設定與儲存 | 變更診斷顯示設定後重啟 Worker，設定與前一次檢查結果仍可讀取。驗收後恢復開啟診斷顯示。 |
| 熱重載、停用、卸載 | 執行中各有一棵合成父子程序。熱重載觸發、停用與移除開發目錄後，已確認兩個程序皆結束。卸載後 Plugin 不在清單中，再裝回後六項全數通過。 |
| 強制停止 | 核對執行檔、父子關係及 Worker 命令列後，強制結束專屬測試 Worker。已確認測試程序樹在 3 秒觀察期限內消失。 |
| 獨立測試 | `npm run build`、以本機 Orca SDK 產生之型別進行型別檢查，以及 `npm test` 的 4 項程序測試全數通過。既有 WPF 建置、.NET 檢查和 Bridge 的 5 項測試也重跑通過。 |

建置和手動重現步驟見 [README.md](../README.md)。若使用 Orca 開發 CLI 驗證，從 `orca-plugin/` 執行以下命令。`plugin dev request` 走實際 Worker，`probe.holdTree` 可另啟動存活最多 30 秒的合成程序樹並回傳兩個 PID，用於重載、停用和卸載的清理驗收。檢查僅針對它所回傳的 fixture 程序。

```powershell
orca --version
orca plugin validate ./dist/plugin --json
orca plugin dev request ./dist/plugin probe.run --json
orca plugin dev request ./dist/plugin probe.status --json
orca plugin shot local.ai-usage-monitor --panel usage --out ./dist/phase1-panel.png --json
```

## 本機基準結果

從 Repository 根目錄執行以下命令。

```powershell
dotnet build AiUsageWidget.csproj -c Release --nologo
dotnet run --project tests/Checks.csproj -c Release
node --test vscode-copilot-bridge/tests/*.test.js
```

| 檢查 | 結果 |
| --- | --- |
| WPF Release 建置 | 通過，零警告及零錯誤。 |
| .NET 既有測試 | 設定、Claude、Copilot 和 Antigravity 檢查通過。 |
| VS Code Bridge 既有測試 | 5 項全數通過。 |
| 獨立 Node 雙向管線 | 通過。以 `node:child_process` 啟動 Node echo 子程序，再以匿名管線寫入並讀回固定測試文字。 |
| Windows DPAPI | 通過。在本機 PowerShell 以 .NET `ProtectedData` 的 CurrentUser 模式對記憶體中的隨機資料進行 `Protect`／`Unprotect` round trip。 |

Phase 1 在已完成還原的工作區重跑 WPF 與 .NET 檢查時，使用 `--no-restore` 避開受工作區沙箱限制的使用者 NuGet 設定路徑。

## 已確認決策與下一步

- 使用者已接受本機 `trusted-worker` 的 Windows 使用者權限。安裝走 Orca 官方審核流程。面板只在可見時進行自動更新，Antigravity 由專屬動作觸發。
- 使用者已選擇一次性 Windows 執行器管理 CLI 程序樹。封裝版 Orca Worker 的 DPAPI 合成資料測試已於 Phase 1 通過。接通 Claude 即時查詢仍須符合 [安全決策門檻](SECURITY.md#claude-即時查詢研究)。
- 本機 Bridge 已升級至 0.1.1，並使用現有 GitHub 授權通過暫停、過期與恢復驗收。升級後需重載仍執行舊 Bridge 的 VS Code 視窗。 [Bridge 版本行為](../../vscode-copilot-bridge/README.md)
- Codex Desktop MSIX 的直接額度回應已通過，只有 MSIX、未安裝 CLI 的 Orca Worker 自動選路仍待驗證。其他 CLI 版本及非 Windows x64 環境留待個別驗證。Claude Fable 偏好可保存，歷史資料依已回報的視窗呈現。 [架構與並行使用](ARCHITECTURE.md#來源與並行使用)

每次階段收尾時更新本頁的實作狀態、實際測試結果、剩餘問題及下一步。有新的架構或憑證決策時，同時更新 [ARCHITECTURE.md](ARCHITECTURE.md) 或 [SECURITY.md](SECURITY.md)。
