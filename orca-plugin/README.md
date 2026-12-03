# AI Usage Monitor for Orca

在 Orca 右側欄查看 Claude、Codex、Antigravity 與 GitHub Copilot。Claude 優先使用 Orca 提供的訂閱額度，側欄會標示回退到 Claude Desktop 紀錄的情況。側欄顯示剩餘額度、來源回報的重置時間、最後更新時間與資料狀態。

## 由 ZIP 安裝

在 GitHub Releases 選擇標題為 `Orca Plugin <版本>` 的發行，下載 `ai-usage-monitor-orca-<版本>-win-x64.zip`，或依下方指令自行封裝。 [Releases](https://github.com/Eddie876/ai-usage-monitor/releases)

將 ZIP 解壓後，在 Orca 的 **Settings → Plugins → Development folders** 加入含 `orca-plugin.json` 的資料夾。 [安裝與除錯](INSTALL.md)

## 從原始碼建置

需要 Windows x64、Orca Desktop 1.4.287 或更新版本、Node.js 24、npm，以及含 C++ x64 工具和 Windows SDK 的 Visual Studio 或 Build Tools。已實測的 Orca 版本為 1.4.287。

```powershell
cd orca-plugin
npm ci
npm run build
npm test
```

開發時從 Orca 加入 `orca-plugin/dist/plugin`。若需產生 Local Plugin ZIP，在 `orca-plugin/` 執行下列指令。封裝會以 Windows 隨附的 `tar.exe` 建立 `dist/ai-usage-monitor-orca-<version>-win-x64.zip`。

```powershell
npm run package
```

建置和封裝可獨立於 Orca CLI。Claude 的訂閱額度使用 Orca Desktop 隨附的 CLI。開發及驗收指令見 [交接文件](docs/HANDOFF.md)。
