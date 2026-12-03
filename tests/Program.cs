using AiUsageWidget;
var tmp = Path.Combine(Path.GetTempPath(), "ai-widget-tests-" + Guid.NewGuid().ToString("N"));
var config = Path.Combine(tmp, "config");
var local = Path.Combine(tmp, "local");
try
{
    var settingsFile = Path.Combine(tmp, "settings", "sources.json");
    if (SourceSettings.Load(settingsFile) != new SourceSettings())
        throw new Exception("All sources must be enabled by default.");
    var settings = new SourceSettings().WithEnabled(MonitorSource.Claude, false).WithEnabled(MonitorSource.Copilot, false);
    if (!settings.TrySave(settingsFile) || SourceSettings.Load(settingsFile) != settings)
        throw new Exception("A subset of enabled sources must persist.");
    var fableHidden = settings.WithQuotaVisible(QuotaGroup.ClaudeFable, false);
    var claudeGptHidden = settings.WithQuotaVisible(QuotaGroup.AntigravityClaudeGpt, false);
    if (fableHidden.IsQuotaVisible(QuotaGroup.ClaudeFable) ||
        !fableHidden.IsQuotaVisible(QuotaGroup.AntigravityClaudeGpt) ||
        claudeGptHidden.IsQuotaVisible(QuotaGroup.AntigravityClaudeGpt) ||
        !claudeGptHidden.IsQuotaVisible(QuotaGroup.ClaudeFable) ||
        !claudeGptHidden.IsQuotaVisible(QuotaGroup.Default))
        throw new Exception("Quota visibility must be independent.");
    foreach (var preference in new[] { fableHidden, claudeGptHidden })
    {
        if (!preference.TrySave(settingsFile) || SourceSettings.Load(settingsFile) != preference)
            throw new Exception("Quota visibility and source preferences must persist together.");
    }
    var manualOnly = settings.WithEnabled(MonitorSource.Codex, false);
    if (!manualOnly.AnyEnabled || manualOnly.AnyAutomaticEnabled || !manualOnly.IsEnabled(MonitorSource.Antigravity))
        throw new Exception("Antigravity alone must keep the manual source enabled without activating automatic monitoring.");
    var paused = manualOnly.WithEnabled(MonitorSource.Antigravity, false);
    if (paused.AnyEnabled || !paused.TrySave(settingsFile) || SourceSettings.Load(settingsFile) != paused)
        throw new Exception("Disabling all sources must persist when replacing settings.");
    File.WriteAllText(settingsFile, "{\"claude\":false,\"copilot\":\"false\",\"other\":false}");
    if (SourceSettings.Load(settingsFile) != new SourceSettings(Claude: false))
        throw new Exception("Missing and invalid fields must default to enabled independently.");
    File.WriteAllText(settingsFile, "{");
    if (SourceSettings.Load(settingsFile) != new SourceSettings())
        throw new Exception("Invalid JSON must fall back to defaults.");
    var blockedPath = Path.Combine(tmp, "blocked-settings", "sources.json");
    Directory.CreateDirectory(blockedPath);
    if (paused.TrySave(blockedPath) || Directory.EnumerateFiles(Path.GetDirectoryName(blockedPath)!).Any())
        throw new Exception("A failed settings replacement must be reported and clean up the temporary file.");

    var dir = Path.Combine(config, "Claude");
    Directory.CreateDirectory(dir);
    var file = Path.Combine(dir, "plan-usage-history.json");
    var storeDir = Path.Combine(local, "Packages", "Claude_test", "LocalCache", "Roaming", "Claude");
    Directory.CreateDirectory(storeDir);
    File.WriteAllText(Path.Combine(storeDir, "config.json"), "{}");
    File.WriteAllText(Path.Combine(storeDir, "Local State"), "{}");
    if (ClaudeLive.FindDataDirectory(config, local) != null) throw new Exception("Incomplete Claude store must not be selected.");
    File.WriteAllText(Path.Combine(storeDir, "plan-usage-history.json"), "{}");
    if (ClaudeLive.FindDataDirectory(config, local) != storeDir) throw new Exception("Store package Claude directory must be detected.");
    File.Delete(Path.Combine(storeDir, "plan-usage-history.json"));
    if (UsageSources.Claude(config, local).Limits.Count != 0) throw new Exception("Missing Claude history must be unknown.");
    var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    File.WriteAllText(file, $"{{\"samples\":[{{\"t\":{now-60000},\"org\":\"old\",\"u\":{{\"fh\":80,\"sd\":90}}}},{{\"t\":{now},\"org\":\"new\",\"u\":{{\"fh\":10,\"sd\":20}}}}]}}");
    var claude = UsageSources.Claude(config, local);
    if (claude.Limits.Count != 2 || claude.Limits[0].Used != 10 || claude.Limits[1].Used != 20 || claude.Limits.Any(x => x.Reset != null)) throw new Exception("The latest sample must not include inferred resets.");
    File.WriteAllText(file, "{}");
    if (UsageSources.Claude(config, local).Limits.Count != 0) throw new Exception("Invalid history must be unavailable.");
    var bridgeDir = Path.Combine(local, "AiUsageWidget"); Directory.CreateDirectory(bridgeDir);
    var bridge = Path.Combine(bridgeDir, "copilot-usage.json");
    File.WriteAllText(bridge, "{\"version\":1,\"account\":\"example\",\"observedAt\":\"" + DateTimeOffset.UtcNow.ToString("O") + "\",\"usedPercent\":60,\"resetAt\":null}");
    var copilot = UsageSources.Copilot(local);
    if (copilot.Limits.Count != 1 || copilot.Limits[0].Used != 60 || copilot.Stale || !copilot.Note!.Contains("example")) throw new Exception("Valid Copilot reading not displayed.");
    if (copilot.Limits[0].Label != "本月" || UsageSources.CopilotPlanLabel("individual") != "Pro" || UsageSources.CopilotPlanLabel("free") != "Free" || UsageSources.CopilotPlanLabel("unknown") != null) throw new Exception("Copilot labels must be recognizable without inventing unknown plans.");
    File.WriteAllText(bridge, "{\"version\":1,\"account\":\"example\",\"observedAt\":\"2020-01-01T00:00:00Z\",\"usedPercent\":60}");
    if (!UsageSources.Copilot(local).Stale) throw new Exception("Old Copilot reading must be stale.");
    File.WriteAllText(bridge, "{\"version\":1,\"account\":\"example\",\"observedAt\":\"" + DateTimeOffset.UtcNow.ToString("O") + "\",\"usedPercent\":-1}");
    if (UsageSources.Copilot(local).Limits.Count != 0) throw new Exception("Invalid percentage must be rejected.");
    var quotaTime = DateTimeOffset.Parse("2026-12-02T00:00:00Z");
    var antigravity = UsageSources.ParseAntigravity("""
        {"status":"SUCCESS","command":{"name":"usage","data":{"groups":[
          {"name":"Claude and GPT models","buckets":[
            {"window":"weekly","remaining_fraction":1},
            {"window":"5h","remaining_fraction":0.5},
            {"window":"5h","remaining_fraction":1.1},
            {"window":"5h"}
          ]},
          {"name":"Gemini Models","buckets":[
            {"window":"weekly","remaining_fraction":0.75,"reset_time":"2026-12-08T00:00:00Z"},
            {"window":"5h","remaining_fraction":0,"reset_time":"1970-01-01T00:00:00Z"},
            {"window":"weekly","remaining_fraction":1,"disabled":true}
          ]}
        ]}}}
        """, quotaTime);
    if (antigravity.Observed != quotaTime || !antigravity.Limits.SequenceEqual(new Limit[]
    {
        new("目前時段 Gemini", 100, null),
        new("本週 Gemini", 25, DateTimeOffset.Parse("2026-12-08T00:00:00Z")),
        new("目前時段 Claude", 50, null, QuotaGroup.AntigravityClaudeGpt),
        new("本週 Claude", 0, null, QuotaGroup.AntigravityClaudeGpt)
    })) throw new Exception("Antigravity must group quotas by model, with the current quota first and each reset time preserved.");
    if (!antigravity.Limits.Where(limit => claudeGptHidden.IsQuotaVisible(limit.Group))
        .Select(limit => limit.Label).SequenceEqual(new[] { "目前時段 Gemini", "本週 Gemini" }))
        throw new Exception("Hiding Claude / GPT must preserve the Gemini buckets.");
    if (UsageSources.ParseAntigravity("""{"status":"SUCCESS","usage":{"total_tokens":12}}""", quotaTime).Observed is not null ||
        UsageSources.ParseAntigravity("invalid output", quotaTime).Observed is not null)
        throw new Exception("Antigravity must reject model responses and malformed reports.");
    var account = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    var org = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    var other = "cccccccc-cccc-cccc-cccc-cccccccccccc";
    var expiry = DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeMilliseconds();
    var json = $"{{\"acct:{account}|client:{org}:https://api.anthropic.com/:user:inference user:profile\":{{\"token\":\"example\",\"expiresAt\":{expiry}}}}}";
    var bytes = System.Text.Encoding.UTF8.GetBytes(json);
    if (ClaudeLive.SelectToken(bytes, account, org, now)?.Token != "example") throw new Exception("Expected matching scoped token.");
    if (ClaudeLive.SelectToken(bytes, account, other, now) != null || ClaudeLive.SelectToken(bytes, other, org, now) != null) throw new Exception("Cross-account tokens must not be selected.");
    if (ClaudeLive.SelectToken(bytes, account, org, expiry) != null) throw new Exception("Expired tokens must not be selected.");
    var alternative = System.Text.Encoding.UTF8.GetBytes($"{{\"acct:{account}|{org}:client:https://api.anthropic.com:user:inference user:profile\":{{\"token\":\"other\",\"expiresAt\":{expiry}}}}}");
    if (ClaudeLive.SelectToken(alternative, account, org, now)?.Token != "other") throw new Exception("Desktop organization-first keys must be supported.");
    var unscoped = System.Text.Encoding.UTF8.GetBytes($"{{\"acct:{account}|{org}:client:https://api.anthropic.com:user:profile\":{{\"token\":\"other\",\"expiresAt\":{expiry}}}}}");
    if (ClaudeLive.SelectToken(unscoped, account, org, now) != null) throw new Exception("Inference scope is required for usage.");
    using var profileJson = System.Text.Json.JsonDocument.Parse($"{{\"account\":{{\"uuid\":\"{account}\"}},\"organization\":{{\"uuid\":\"{org}\"}}}}");
    if (!ClaudeLive.ProfileMatches(profileJson.RootElement, account, org) || ClaudeLive.ProfileMatches(profileJson.RootElement, account, other)) throw new Exception("OAuth account and organization must match the selected desktop profile.");
    using var flatProfile = System.Text.Json.JsonDocument.Parse($"{{\"account_uuid\":\"{account}\",\"organization_uuid\":\"{org}\"}}");
    if (!ClaudeLive.ProfileMatches(flatProfile.RootElement, account, org) || ClaudeLive.ProfileMatches(flatProfile.RootElement, account, other)) throw new Exception("Flat OAuth profile IDs must also be matched exactly.");
    var history = System.Text.Encoding.UTF8.GetBytes($"{{\"samples\":[{{\"t\":1,\"org\":\"{other}\"}},{{\"t\":2,\"org\":\"{org}\"}}]}}");
    if (ClaudeLive.LatestOrganization(history) != org) throw new Exception("Latest desktop organization not selected.");
    var key = System.Security.Cryptography.RandomNumberGenerator.GetBytes(32);
    var nonce = System.Security.Cryptography.RandomNumberGenerator.GetBytes(12);
    var cipher = new byte[bytes.Length]; var tag = new byte[16];
    using (var aes = new System.Security.Cryptography.AesGcm(key, 16)) aes.Encrypt(nonce, bytes, cipher, tag);
    var frame = System.Text.Encoding.ASCII.GetBytes("v10").Concat(nonce).Concat(cipher).Concat(tag).ToArray();
    if (!ClaudeLive.DecryptTokenCache(frame, key).SequenceEqual(bytes)) throw new Exception("Desktop token cache decryption failed.");
    frame[^1] ^= 1;
    try { ClaudeLive.DecryptTokenCache(frame, key); throw new Exception("Tampered ciphertext accepted."); } catch (System.Security.Cryptography.CryptographicException) { }
    using var usageJson = System.Text.Json.JsonDocument.Parse("{\"five_hour\":{\"utilization\":25,\"resets_at\":\"2027-01-01T00:00:00Z\"},\"seven_day\":{\"utilization\":101}}");
    var windows = ClaudeLive.ParseWindows(usageJson.RootElement);
    if (windows.Count != 1 || windows[0].Used != 25 || windows[0].Reset is null) throw new Exception("Reported quota windows not validated.");
    using var fableUsage = System.Text.Json.JsonDocument.Parse("""
        {
          "five_hour": { "utilization": 25 },
          "seven_day": { "utilization": 50 },
          "limits": [
            null,
            { "kind": "weekly_scoped", "percent": 60, "scope": { "model": { "display_name": "Opus" } } },
            { "kind": "weekly_scoped", "percent": -5, "scope": { "model": { "display_name": "Fable" } } },
            { "kind": "weekly_scoped", "percent": 44, "resets_at": "2027-01-02T00:00:00Z", "is_active": false,
              "scope": { "model": { "id": null, "display_name": "Fable" } } },
            { "kind": "weekly_scoped", "percent": 44, "scope": { "model": { "display_name": "Fable" } } }
          ]
        }
        """);
    var fableWindows = ClaudeLive.ParseWindows(fableUsage.RootElement);
    if (!fableWindows.SequenceEqual(new Limit[] {
        new("目前時段", 25, null), new("本週", 50, null),
        new("Fable 本週", 44, new DateTimeOffset(2027, 1, 2, 0, 0, 0, TimeSpan.Zero), QuotaGroup.ClaudeFable)
    })) throw new Exception("Fable should appear once, after the subscription windows, with its own utilization and reset.");
    if (!fableWindows.Where(limit => fableHidden.IsQuotaVisible(limit.Group)).SequenceEqual(fableWindows.Take(2)))
        throw new Exception("Hiding Fable must preserve the Claude subscription windows.");

    using var unusedFable = System.Text.Json.JsonDocument.Parse("""
        { "five_hour": null, "limits": [
          { "kind": "weekly_scoped", "percent": 0, "scope": { "model": { "display_name": "fable 5.2" } } }
        ] }
        """);
    if (!ClaudeLive.ParseWindows(unusedFable.RootElement).SequenceEqual(new Limit[] { new("Fable 本週", 0, null, QuotaGroup.ClaudeFable) }))
        throw new Exception("A valid zero-usage Fable window should still appear when there is no session limit.");
    Console.WriteLine("Source settings, Claude, Copilot, and Antigravity checks passed.");
}
finally { if (Directory.Exists(tmp)) Directory.Delete(tmp, true); }
