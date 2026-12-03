# Orca Plugin 實作順序與驗收

首版交付 Windows x64 的本機 Orca Plugin。技術基準為 Orca v1.4.287。Plugin 以 TypeScript 撰寫，CLI 程序樹由一次性 Win32 執行器管理。使用者已確認採用本機 `trusted-worker`、只在面板可見時自動更新，以及另行驗證 Claude 即時路徑。Claude 歷史模式可在即時路徑仍待確認時驗收及發布。

## Phase 0–2｜文件、實機門檻與核心

1. Phase 0 將評估及確認事項放在本目錄，證據和未驗證項目見 [HANDOFF.md](HANDOFF.md)。
2. Phase 1 建立獨立的 TypeScript 套件、可安裝的 `orca-plugin.json`、最小 TSX 面板與 Worker。以 npm 腳本提供型別檢查、測試及封裝，依官方 SDK 型別驗證。正常建置、安裝與執行皆可獨立於 Orca CLI。開發時從 Orca 的 **Settings → Plugins → Development folders** 加入目錄並審核啟用，使用 Plugin 列的重新啟動及面板載入錯誤除錯。 [官方安裝與除錯流程](https://github.com/stablyai/orca/blob/v1.4.287/docs/reference/plugin-authoring.md#2-load-it-while-you-work)
3. Phase 1 在 Windows x64 封裝版 Orca 實測，記錄版本及結果。以合成子程序驗證 stdin/stdout 雙向通訊、stderr 規模限制、正常退出與強制停止時的 Windows 程序樹清理。另驗證合成測試檔讀取、無憑證 HTTPS、設定及快取跨重啟持久化、右側欄掛載、熱重載及停用。獨立 Node 通過的測試不計為 Orca Worker 的結果。受政策拒絕的操作須回報不可用。
4. Phase 2 實作 Domain、Provider 介面、每來源的取消與重複請求合併、快取及 Orca 設定。面板向 Worker 請求載入、更新自動來源與更新 Antigravity。每個來源獨立產生成功或錯誤狀態。先完成假時鐘、合成快照及取消交錯的測試。

## Phase 3–5｜Provider 與面板

| 來源 | 實作與驗收重點 |
| --- | --- |
| Codex | 程序總期限 30 秒。以 stdio JSONL 送出 `initialize` 並等成功，再送 `initialized` 和 `account/rateLimits/read`。依請求 ID 匹配回應，忽略無關通知。支援 `rateLimitsByLimitId.codex` 及相容的舊 `rateLimits`，以 Unix 秒解析 `resetsAt`。測試未知或截斷資料、請求錯誤、無登入與找不到 CLI。 [官方協定](https://learn.chatgpt.com/docs/app-server) |
| Antigravity | 專屬按鈕才執行版本檢查及 `agy -p /usage --output-format json`。驗證版本至少 `1.1.11`，沿用 `AGY_CLI_DISABLE_AUTO_UPDATE`，兩步共用 25 秒限時。驗證 `SUCCESS`、`command.name` 和額度群組，排除無效比例、停用 bucket 和無效重置時間。驗收啟用、開面板、排程及全域更新時 CLI 啟動次數為零。 [官方 CLI 行為](https://antigravity.google/docs/cli/headless/) |
| Copilot | 唯讀 Bridge v1，讀取上限 64 KiB，觀測時間超過五分鐘標示過期。保留無上限、未知方案與無重置時間。測試更新中斷、無效版本、Bridge 錯誤、暫停、登出與帳號變更。從 WPF 暫停或恢復 Bridge 查詢時，確認 Plugin 的讀取與顯示能反映檔案狀態。 |
| Claude | 歷史來源沿用原版候選目錄與最新樣本選擇，保留 4 MiB 讀取上限及 30 分鐘過期判定。測試缺檔、無效樣本、切換組織及無有效重置時間。只用合成資料驗證 Orca Worker 能以目前 Windows 使用者呼叫 DPAPI helper。即時查詢依 [SECURITY.md](SECURITY.md) 決定是否進入實作。 |

右側欄驗收包含全域及 Antigravity 個別更新、Provider 啟停、Fable 與 Claude／GPT 顯示偏好、最後更新時間、重置倒數、剩餘額度與過期狀態。來源不具備個別額度視窗時，該偏好可保存，畫面只呈現來源回報的視窗。檢查深淺主題、窄欄及鍵盤操作。以追蹤請求數驗證面板隱藏時停止自動查詢，倒數計時本身無額外 Provider 呼叫。

## Phase 6–7｜回歸與封裝

- 用假 CLI 驗證掛住、輸出或單行超限、提前退出、連按更新、停用後晚到回應、工作程序被強制結束等情境。在 Windows 用父子程序 fixture 查核停用、卸載與強制停止後無程序殘留。
- 與 WPF 及 Bridge 並行驗收。確認 Plugin 無共享寫入，Bridge 暫停和恢復依 WPF 原設定，並記錄 Codex 的實際平行查詢情況。重跑 [既有基準檢查](HANDOFF.md#本機基準結果)。
- 在 Windows x64 本機建置與手動發布獨立的 Local Plugin ZIP。包含 manifest、Worker、面板、Windows 執行器及安裝與除錯說明。測試從解壓目錄重新安裝，記錄驗收過的 Orca 版本及限制。WPF 和 Bridge 各自沿原流程建置，維持 Repository 不使用 GitHub Actions 的原則。
