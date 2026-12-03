# AI Usage Monitor for Orca 安裝說明

此套件適用於 Windows x64 與 Orca Desktop 1.4.287 或更新版本。已驗證 Orca Desktop 1.4.287。ZIP 已含 Windows 執行器，安裝時可直接使用解壓目錄。

## 安裝與重裝

1. 將 ZIP 完整解壓到要長期保留的資料夾，確認同一層有 `orca-plugin.json`、`src` 和 `native`。
2. 在 Orca 開啟 **Settings → Plugins → Development folders**。如已載入同一套 Plugin 的舊資料夾，先移除該目錄，再加入新的解壓目錄。
3. 檢閱 **AI Usage Monitor** 的權限並啟用。它以目前 Windows 使用者的權限執行背景 Worker。Orca Host API 權限涵蓋此 Plugin 自有的設定與儲存。
4. 在工作區右側欄開啟 **AI Usage Monitor**。頂端刷新圖示會立即更新已啟用的 Claude、Codex 與 Copilot。側欄可見時也會每分鐘刷新一次。Antigravity 使用卡片右上角的專屬刷新圖示。
5. 到 **Settings → Plugins → AI Usage Monitor** 開關來源或設定 Claude 與 Antigravity 的方案名稱。停用的來源會從側欄隱藏。進度條表示已用額度，旁邊的數字表示剩餘額度。

## 資料來源與除錯

- **Claude** 優先透過 Orca Desktop 隨附 CLI 讀取 Orca 目前帳號的訂閱額度。請在 Orca 的 **Settings → AI provider accounts → Claude** 確認已連接有訂閱額度的帳號。側欄使用 Orca 回報的更新及重置時間。Orca 尚無額度時，側欄會註明並顯示 Claude Desktop 的最近紀錄。
- **Codex** 使用可直接啟動的官方 `codex.exe`。若找不到可用執行檔，請安裝官方 Codex CLI。
- **Antigravity** 需要已登入的官方 `agy` 1.1.11 或更新版本。
- **GitHub Copilot** 讀取獨立安裝的 VS Code Copilot Bridge。保持 VS Code 開啟，並依 Bridge 說明連接 GitHub。若透過 WPF 暫停或恢復 Copilot 監控，請用 Bridge 0.1.1 或更新版本，升級後重載仍執行舊版的 VS Code 視窗。
- 若側欄無法載入，確認 Orca 版本、審核狀態及解壓目錄。可從 **Settings → Plugins** 的 Plugin 項目重新啟動 Worker。各來源的錯誤會顯示在側欄。

從 **Development folders** 移除解壓目錄即可卸載。WPF 與 VS Code Bridge 各自安裝。
