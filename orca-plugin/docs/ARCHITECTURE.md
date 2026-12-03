# Orca Plugin 架構與 Phase 0 評估

## 架構決策

A2 在 Orca v1.4.287 的文件與程式碼層面可行。首版以 **Windows x64、本機 Orca Desktop、目前 Windows 使用者**為驗收範圍。WPF、VS Code Bridge 與 Plugin 留在同一個 Repository。Plugin 在 `orca-plugin/` 自行建置、安裝及發布。遠端 Runtime、SSH、WSL 和其他平台留待個別驗證。

Phase 0 審查涵蓋 WPF 視窗與設定、四個用量來源、VS Code Bridge 和兩邊既有測試。證據基準為本專案 `1806a02716013d157e8275755f759ea852e166c5`，以及 Orca `v1.4.287`（`2b532cbb78828706c43415fb5052adddca152c19`）。Phase 1 已在該版 Windows x64 Worker 驗證檔案、雙向管線、HTTPS、設定、儲存、合成 DPAPI 及程序樹清理。實機證據見 [HANDOFF.md](HANDOFF.md)。

## Orca 執行環境

| 項目 | 已知能力與限制 |
| --- | --- |
| Worker | Orca 以 Electron 的 Node 模式啟動獨立的 `trusted-worker`，由使用者先審核。Worker 使用目前 Windows 帳號的作業系統權限。Orca 的 capabilities 管理 Host API 呼叫，並透過環境變數允許清單傳入 `PATH`、`APPDATA`、`LOCALAPPDATA` 等值。 [官方指南](https://github.com/stablyai/orca/blob/v1.4.287/docs/reference/plugin-authoring.md) · [Worker 環境](https://github.com/stablyai/orca/blob/v1.4.287/src/main/plugins/workers/parent-process/plugin-worker-env.ts) |
| 檔案、子程序、雙向 stdio、HTTPS | Worker 載入器沿用 Node 解析，封裝版 Orca v1.4.287 Windows Worker 的合成測試已通過。面板是隔離的桌面 guest，沒有 Node 或任意本機檔案介面，外部網路由 Orca 阻擋。 [模組載入](https://github.com/stablyai/orca/blob/v1.4.287/src/main/plugins/workers/child-runtime/plugin-worker-source-hooks.ts) · [面板隔離](https://github.com/stablyai/orca/blob/v1.4.287/docs/reference/plugin-isolated-frames.md) |
| 原生 Node Addon | 原始碼顯示一般 Node 套件走標準解析。`.node` 的載入、封裝分發及相容性仍未經實機驗證。已選擇一次性 Win32 執行器管理 CLI 程序。 |
| 生命週期 | `main` 的預設匯出為 `activate(orca)`，可另匯出 `deactivate()`。面板請求可喚醒 Worker。上游目前在閒置五分鐘後可回收 Worker。正常停止時若 `deactivate()` 未能在約兩秒內完成，Orca 會強制結束 Worker 本身。 [Worker 啟動與停止](https://github.com/stablyai/orca/blob/v1.4.287/src/main/plugins/workers/parent-process/plugin-host-process.ts) · [閒置時限](https://github.com/stablyai/orca/blob/v1.4.287/src/shared/plugins/workers/plugin-host-protocol.ts) |
| 介面 | 採 `orca-plugin.json` 格式 2、`execution: "trusted-worker"`、Host API major 1、TypeScript Worker 與右側欄 `components` TSX。面板透過 `plugin.request`、`plugin.on` 與自己的 Worker 交換已驗證的資料。設定與快取分別使用 `settings:own` 和 `storage:own`。 [Manifest](https://github.com/stablyai/orca/blob/v1.4.287/docs/reference/plugin-manifest.md) · [面板 SDK](https://github.com/stablyai/orca/blob/v1.4.287/docs/reference/plugin-declarative-ui.md) |

Host API 1.10 未列出 Usage 查詢或訂閱。Claude Adapter 使用同版 Orca Desktop 隨附的公開 `orca account list --json` 指令及其實測的 `result.rateLimits.claude` 欄位。CLI 在來源過期時可循 Orca 原有的刷新與限制政策更新。Plugin 建置可獨立於 Orca CLI，執行時由 CLI 負責與 Orca 主機通訊。將來若有正式 Usage Host API，可替換此 Adapter。 [Host API](https://github.com/stablyai/orca/blob/v1.4.287/docs/reference/plugin-host-api.md) · [Orca 額度回應型別](https://github.com/stablyai/orca/blob/v1.4.287/src/shared/agent-usage/rate-limits/rate-limit-types.ts) · [CLI 回應背景](https://github.com/stablyai/orca/pull/37467)

## 資料流與介面

`Provider Adapter → Usage Service → 正規化快照與快取 → Sidebar`。Platform 層提供 Windows 路徑、檔案讀取與程序執行。若 Claude 即時模式日後通過審核，Credential Resolver 負責憑證解析與身分核對，與 Usage 查詢分開維護，兩者共用單次執行的 helper 邊界。

- `UsageProvider` 提供 `id`、`refreshMode` 與 `fetchUsage(signal): Promise<UsageSnapshot>`。每個 Adapter 驗證自己的外部資料。Domain、快取、排程與 UI 只接收統一模型。Worker 已有 `usage.status`、`usage.setSetting`、`usage.refreshAutomatic` 與 `usage.refreshAntigravity`。
- `UsageSnapshot` 表示來源、觀測時間、可選的方案及額度視窗。有限額度使用 `usedPercent`，無上限使用獨立視窗類型。重置時間可空。查詢失敗時保留最後有效快照並標示過期，明確登出或帳號切換時清除快照。歷史來源超過 30 分鐘、Bridge 超過五分鐘，或任何視窗已達來源回報的重置時間時，狀態顯示為過期。
- `UsageService` 會共用同一來源進行中的查詢。停用來源或最後一位等待者取消時中止工作並拒絕晚到結果。側欄的 `setup` 每秒讀 Orca 公開的 `PanelContext.visible`，在可見時立即並每 60 秒刷新已啟用的自動來源。隱藏後中止該面板的自動請求，卸載即清除計時器。倒數使用獨立的本地顯示時鐘。
- 面板以已用百分比畫進度條，數字顯示剩餘百分比。無有效重置時間時顯示未知，已到重置時間時提示等待更新。Provider 開關、Claude Fable、Antigravity Claude／GPT 與本機方案標籤使用 Orca 自有設定。停用的來源會從側欄隱藏。

## 來源與並行使用

| Provider | 首版資料來源與更新 | 相容性與共用狀態 |
| --- | --- | --- |
| Claude | 優先讀取 Orca 選定帳號的 5 小時、每週與可用的 Fable 額度。使用 Orca 回報的更新與重置時間，超過 30 分鐘提示待更新。Orca 尚未提供額度時，可回退到 Claude Desktop 的 `plan-usage-history.json`。 | Orca 各來源的原有更新政策會影響 CLI 回傳時間。已知帳號切換且新帳號未提供額度時清除舊快照。帳號標記只在記憶體比較。歷史回退保留原樣本時間，重置與方案依來源資料及本機顯示設定呈現。 |
| Codex | 官方 `codex app-server` 的 `account/rateLimits/read`，自動與全域手動更新。 | 與 WPF 或 Orca 原生額度功能並行時，可能對同一帳號各自查詢。Plugin 使用自己的路徑解析，避開 WPF 的 `codex-cache`。支援可直接執行的官方 CLI 或 Desktop binary，無法直接執行 MSIX binary 時提示安裝官方 CLI。 |
| Antigravity | 官方 `agy` 的 `/usage`，只由專屬更新按鈕觸發。 | 啟動、全域更新及背景排程均不觸發版本檢查或額度查詢。兩個程式各自手動點擊仍可能同時查詢。 |
| Copilot | 唯讀 `%LOCALAPPDATA%\AiUsageWidget\copilot-usage.json`，自動與全域手動讀取。 | Bridge 是唯一向 GitHub 查詢的元件。它仍依 WPF `sources.json` 控制監控。Plugin 自有開關只控制讀取及呈現。WPF 暫停 Bridge 後，Plugin 依檔案觀測時間標示舊資料。 |

並行分析以現有程式的實際讀寫與排程為基準。 [Claude 即時查詢](../../ClaudeLive.cs) · [Provider 與解析器](../../UsageSources.cs) · [WPF 排程](../../MainWindow.xaml.cs) · [WPF 設定](../../SourceSettings.cs) · [Copilot Bridge](../../vscode-copilot-bridge/extension.js)
