# Orca Plugin 安全與資料邊界

## 權限與輸入

使用者已同意以 Orca 官方 `trusted-worker` 方式審核、安裝本機 Plugin。安裝說明須指出 Worker 可使用目前 Windows 帳號可讀的檔案及可執行的程序。宣告的 `settings:own`、`storage:own` 只涵蓋 Orca 自有設定和儲存。面板只接收經過驗證的額度、時間、顯示標籤與狀態，所有 Provider 入口由 Worker 管理。若企業政策或主機限制拒絕必要操作，該功能應回報不可用。 [Orca 執行模式](https://github.com/stablyai/orca/blob/v1.4.287/docs/reference/plugin-authoring.md) · [隔離面板](https://github.com/stablyai/orca/blob/v1.4.287/docs/reference/plugin-isolated-frames.md)

- 在讀取和解析時限制檔案、串流、JSON 行及累積輸出的大小。外部文字僅以文字呈現。錯誤回傳固定診斷碼及可公開的狀態資訊，原始 stdout、stderr、HTTP body、標頭與憑證資料留在邊界內。快取只存正規化的額度與時間等所需欄位。
- Codex 的登入由官方 app-server 管理。Antigravity 由官方 `agy` 管理登入及 Google API 呼叫。Plugin 的 Copilot Adapter 只讀 Bridge 結果檔，不呼叫 GitHub API，也不讀取或改寫 Bridge 的授權與監控設定。

## Windows 程序管理

已確認使用一次性 Win32 執行器。一次呼叫建立一個 Job Object 與一個直接子程序，查詢結束即退出。這讓程序樹清理獨立於 Electron 的 Native Addon 相容性，代價是增加一次程序啟動及 Win32 封裝維護。

- Worker 解析官方執行檔的絕對路徑並選擇固定的操作及參數。執行器以明確的應用程式路徑啟動，不使用 shell。以限定的環境變數及與工作區無關的目錄執行，不將 Worker 的 Electron 啟動標記或 Plugin 資料傳入 CLI。
- 建立程序時使用 `PROC_THREAD_ATTRIBUTE_JOB_LIST`，讓子程序在開始執行前進入設有 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` 的 Job。Job handle 保持不可繼承。若建立 Job 或程序失敗，回報不可用。Worker 與執行器使用匿名管線，分開處理 Worker 控制管線的存活與 Provider stdin 的關閉。
- 執行器直接監看 Worker 控制管線及 Windows 程序 handle，並設獨立的查詢期限。零長度控制訊框會關閉 Provider stdin，Worker 控制管線保持開啟。取消、逾時、輸出超限、正常結束或 Worker 管線斷開時，關閉 Job 並回收程序樹。Worker 的 `deactivate()` 取消查詢並清理計時器和監聽器。驗收包含 Worker 未能執行 `deactivate()` 的強制停止。

上游停止方式及 OS 保證。 [Orca Worker 啟停](https://github.com/stablyai/orca/blob/v1.4.287/src/main/plugins/workers/parent-process/plugin-host-process.ts) · [Windows Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects) · [程序建立屬性](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute)

## Claude 即時查詢研究

Claude 的訂閱額度透過同版 Orca Desktop 隨附的 CLI 讀取。Win32 執行器使用固定的 `orca.exe account list --json`，採用既有程序樹、期限及輸出限制。外掛只保存正規化的額度、時間和方案。帳號識別只用於記憶體內的切換檢查。登入與上游額度查詢由 Orca 管理。 [Orca 額度回應型別](https://github.com/stablyai/orca/blob/v1.4.287/src/shared/agent-usage/rate-limits/rate-limit-types.ts)

Claude 歷史 Adapter 的檔案 I/O 限於搜尋及唯讀 `plan-usage-history.json`，單次最多 4 MiB。對照的組織標記留在記憶體，歷史快照保留用量和時間。 [歷史 Adapter](../src/providers/claude.ts)

現有 WPF 即時查詢使用 Windows DPAPI，驗證 token 的適用帳號、組織、時效及 scope，並在讀取額度前向服務端核對帳號與組織。回傳前再確認本機選擇未變動。其請求固定兩個 Anthropic HTTPS 端點並阻止重新導向。這些是日後評估任何即時方案的最低安全要求。 [現有 WPF 實作](../../ClaudeLive.cs) · [Windows DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptunprotectdata)

WPF 現用 Claude Code 的 User-Agent 呼叫 `/api/oauth/profile` 與 `/api/oauth/usage`。尚無可依賴的公開相容性合約或 Anthropic 對此用途的支援證據。Anthropic 指引禁止第三方工具冒用身分，對面向他人的工具提供官方授權選項。Claude Console 管理 API 的用量報告覆蓋不同資料，無法假設它提供 Claude Desktop 訂閱額度。即時模式不得沿用 Claude Code 的身分標記。 [Anthropic 訂閱驗證指引](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account) · [Anthropic Usage and Cost API](https://platform.claude.com/docs/en/manage-claude/usage-cost-api)

| 方案 | 優點 | 風險與成本 |
| --- | --- | --- |
| 一次性 Windows helper | 優先驗證。可重用目前 WPF 的 Windows 憑證處理，在 helper 內完成身分核對與 HTTPS，Worker 只收到快照。 | 需維護額外二進位與封裝，並在支援的 Windows 發行環境驗證程序生命週期。 |
| Node-API 原生模組 | 呼叫 Windows DPAPI 時少一次程序啟動。 | 需驗證並維護封裝版 Orca 與 CPU 架構的相容性。若把 token 交給 TypeScript 發送請求，明文會進入較長壽的 Worker 及 JavaScript 記憶體。 |
| PowerShell | Windows DPAPI 合成驗證成本低。 | 需處理執行政策、指令記錄與 stdout 邊界。僅保留為合成驗證備選。 |

若日後評估外掛直接使用 Claude 訂閱驗證，先取得 Anthropic 對這種整合的支援依據及使用者確認，並在 Orca Worker 通過合成測試。Agent SDK 的結構化 `/usage` 有官方文件，Anthropic 對第三方產品提供 Claude 訂閱登入或額度另有核准要求。 [Agent SDK 驗證說明](https://code.claude.com/docs/en/agent-sdk/overview#get-started)

日後獲准時，用 Windows 原有的 CurrentUser DPAPI 與可靠的加解密函式庫處理憑證。驗證身分變更與未知保護格式時安全失敗。任一明文 token 或解密金鑰不得寫入檔案、設定、快取、日誌、程序參數、環境變數、程序輸出或 UI。盡快清除可控制的明文 buffer 並讓 helper 退出。固定 HTTPS 目的地、驗證 TLS、拒絕重新導向，並限制讀取大小。遇到 `429` 遵守 `Retry-After`，無有效標頭時沿用原版四分鐘冷卻。重複點擊不會略過冷卻。
