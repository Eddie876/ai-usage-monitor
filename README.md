# AI Usage Monitor

在 Windows 桌面或 Orca 側欄查看 Claude、Codex、GitHub Copilot 和 Antigravity 的剩餘額度及重置倒數。

## 下載

- **Windows 桌面版**：從最新版下載 `AI-Usage-Monitor-v<版本>-win-x64.zip`。後續發行標題使用 `Windows Desktop <版本>`。 [下載桌面版](https://github.com/Eddie876/ai-usage-monitor/releases/latest)
- **Orca 外掛**：在 Releases 選擇標題為 `Orca Plugin <版本>` 的發行，下載 `ai-usage-monitor-orca-<版本>-win-x64.zip`。也可以從原始碼封裝 ZIP。 [Releases](https://github.com/Eddie876/ai-usage-monitor/releases) · [安裝與建置](orca-plugin/README.md)
- **VS Code Copilot Bridge**：使用 GitHub Copilot 時另外安裝 `.vsix`。桌面版 Release 隨附 `ai-usage-widget-copilot-bridge.vsix`。 [Bridge 說明](vscode-copilot-bridge/README.md)

## Windows 桌面版安裝與使用

桌面視窗可拖曳、置頂，失焦時會半透明。關閉按鈕會將程式隱藏至系統匣。

1. 解壓縮桌面版 ZIP，保留所有檔案，執行 `AiUsageWidget.exe`。程式自帶 .NET 執行環境。
2. 登入 Claude Desktop 和 Codex Desktop。
3. 在 VS Code 執行「Extensions: Install from VSIX...」，選擇 `ai-usage-widget-copilot-bridge.vsix`；重新載入後執行「AI 額度：連接 VS Code 的 GitHub 帳號」並依提示授權。使用 Copilot 資料時需保持 VS Code 開啟。
4. 若要查 Antigravity，安裝官方 CLI `agy`（1.1.11 以上）並在 CLI 登入 Google 帳號。按 Antigravity 卡片上的 ↻，或由系統匣選「更新 Antigravity 額度」。

在系統匣右鍵可立即更新、複製 Claude 連線狀態、設定開機啟動或結束程式。請先結束舊版再執行新版。

在系統匣右鍵開啟「監控來源」，可分別勾選 Claude、Codex、GitHub Copilot 和 Antigravity。預設全部開啟，也可全部關閉。變更會立即套用並在重啟後保留。重新勾選 Antigravity 後，請手動更新額度。若要讓取消勾選 GitHub Copilot 同時暫停向 GitHub 查詢，請將 VS Code 的 AI 額度 Copilot Bridge 更新至 0.1.1 或更新版本。重新勾選 Copilot 後會在下次排程或手動更新時恢復查詢，原有授權可繼續使用。

在系統匣右鍵開啟「額度顯示」，可分別勾選「Claude · Fable」與「Antigravity · Claude / GPT」。兩者預設顯示，變更會立即套用並在重啟後保留。

## Windows 桌面版資料來源與限制

- **Claude**：讀取目前 Windows 使用者的 Claude Desktop 本機資料，使用 Windows 保護的 OAuth 登入資料查詢用量，並核對帳號與組織；token 在記憶體使用，不寫入其他檔案或記錄。若即時查詢失敗，會使用本機用量紀錄，重置時間可能未知。方案標籤目前固定顯示 Team，並非自動偵測。
- **Codex**：透過 Codex app-server 查詢帳號額度。
- **Copilot**：VS Code 擴充套件使用已授權的 GitHub 登入查詢 premium requests，每分鐘將帳號名稱、用量及時間寫入 `%LOCALAPPDATA%\AiUsageWidget\copilot-usage.json`，不寫入 token。請確認授權的 GitHub 帳號是使用 Copilot 的帳號。
- **Antigravity**：手動更新時執行官方 `agy -p /usage --output-format json`，顯示 CLI 回傳的額度和重置時間。啟動、一般「立即更新」及定時更新都不查詢 Antigravity。重置倒數使用最近一次讀取的資料在本機更新。

Claude 與 Copilot 的部分資料依賴非公開穩定的介面，可能因服務更新、帳號方案或組織政策而失效。額度與重置時間僅供參考；沒有來源資料時不推算重置時間。若 Claude 查詢失敗，可透過系統匣複製不含憑證的診斷狀態；其中包含本機帳號與路徑，分享前請自行檢查。

## 從原始碼建置桌面版

需要 Windows 與 .NET 10 SDK：

```powershell
dotnet publish .\AiUsageWidget.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o .\publish
```

執行 `publish\AiUsageWidget.exe`，並保留同目錄的 DLL。測試：

```powershell
dotnet run --project tests\Checks.csproj -c Release
node --test vscode-copilot-bridge/tests/*.test.js
```

本專案不設定或執行 GitHub Actions。

## 發行與版號

桌面版與 Orca 外掛共用 `main`，各自發行及升版。Bridge 也有獨立版號。

| 發行項目 | Git tag | GitHub Release 標題 | 版號來源 |
| --- | --- | --- | --- |
| Windows 桌面版 | `v<版本>` | `Windows Desktop <版本>` | [AiUsageWidget.csproj](AiUsageWidget.csproj) |
| Orca 外掛 | `orca-v<版本>` | `Orca Plugin <版本>` | [orca-plugin.json](orca-plugin/orca-plugin.json) |
| Copilot Bridge | `bridge-v<版本>` | `Copilot Bridge <版本>`（獨立發行 VSIX 時） | [package.json](vscode-copilot-bridge/package.json) |

- 修正和小幅介面調整升 patch，新增功能升 minor。只升有交付變更的項目。已交付套件若要更換內容，使用新版本。
- Bridge 共用資料格式變更時，驗證桌面版與 Orca 的讀取相容性，在發行說明列出相容版本和升級順序。
- 桌面版使用 GitHub 的 `Latest` 下載入口。獨立發行 Orca 或 Bridge 時，將 `make_latest` 設成 `false`，並依發行標題辨識下載。 [GitHub Releases 設定](https://docs.github.com/en/rest/releases/releases#create-a-release)
- Orca 發行前核對 manifest、`package.json`、`package-lock.json`、tag 與 ZIP 檔名的版號。 [Orca 發行交接](orca-plugin/docs/HANDOFF.md#發行交接)
