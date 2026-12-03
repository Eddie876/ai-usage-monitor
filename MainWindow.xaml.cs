using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using Forms = System.Windows.Forms;
using Microsoft.Win32;

namespace AiUsageWidget;

public partial class MainWindow : Window
{
    private static readonly (MonitorSource Source, string Name, string MenuLabel)[] Sources =
    {
        (MonitorSource.Claude, "Claude", "Claude"),
        (MonitorSource.Codex, "Codex", "Codex"),
        (MonitorSource.Copilot, "Copilot", "GitHub Copilot"),
        (MonitorSource.Antigravity, UsageSources.AntigravityProvider, "Antigravity")
    };
    private static readonly string SettingsDirectory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AiUsageWidget");
    private readonly string positionFile = Path.Combine(SettingsDirectory, "window.json");
    private readonly string sourcesFile = Path.Combine(SettingsDirectory, "sources.json");
    private readonly Forms.NotifyIcon tray;
    private readonly System.Drawing.Icon trayIcon;
    private readonly Forms.ToolStripMenuItem refreshMenuItem;
    private readonly Forms.ToolStripMenuItem antigravityRefreshMenuItem;
    private readonly Forms.ToolStripMenuItem claudeDiagnosticMenuItem;
    private readonly DispatcherTimer timer = new() { Interval = TimeSpan.FromMinutes(1) };
    private readonly DispatcherTimer antigravityDisplayTimer = new() { Interval = TimeSpan.FromMinutes(1) };
    private readonly Dictionary<MonitorSource, Usage> readings = new();
    private readonly Dictionary<MonitorSource, CancellationTokenSource> requests = new();
    private SourceSettings sourceSettings;
    private Usage? antigravity;
    private CancellationTokenSource? antigravityQuery;
    private bool exiting, loaded;
    private record WindowPosition(double Left, double Top);

    public MainWindow()
    {
        InitializeComponent();
        sourceSettings = SourceSettings.Load(sourcesFile);
        trayIcon = CreateTrayIcon();
        tray = new Forms.NotifyIcon { Icon = trayIcon, Text = "AI 額度", Visible = true };
        var menu = new Forms.ContextMenuStrip();
        menu.Items.Add("顯示／隱藏", null, (_, _) => ToggleWindow());
        refreshMenuItem = new Forms.ToolStripMenuItem("立即更新", null, async (_, _) => await Refresh());
        menu.Items.Add(refreshMenuItem);
        antigravityRefreshMenuItem = new Forms.ToolStripMenuItem("更新 Antigravity 額度", null, async (_, _) => await RefreshAntigravity());
        menu.Items.Add(antigravityRefreshMenuItem);
        var sourceMenu = new Forms.ToolStripMenuItem("監控來源");
        foreach (var (source, _, label) in Sources)
        {
            var item = new Forms.ToolStripMenuItem(label) { Checked = sourceSettings.IsEnabled(source) };
            item.Click += async (_, _) => await ToggleSource(source, item);
            sourceMenu.DropDownItems.Add(item);
        }
        menu.Items.Add(sourceMenu);
        var quotaMenu = new Forms.ToolStripMenuItem("額度顯示");
        foreach (var (group, label) in new[]
        {
            (QuotaGroup.ClaudeFable, "Claude · Fable"),
            (QuotaGroup.AntigravityClaudeGpt, "Antigravity · Claude / GPT")
        })
        {
            var item = new Forms.ToolStripMenuItem(label) { Checked = sourceSettings.IsQuotaVisible(group) };
            item.Click += (_, _) => ToggleQuota(group, item);
            quotaMenu.DropDownItems.Add(item);
        }
        menu.Items.Add(quotaMenu);
        claudeDiagnosticMenuItem = new Forms.ToolStripMenuItem("複製 Claude 連線狀態", null, (_, _) =>
        {
            try { Clipboard.SetText(ClaudeLive.DiagnosticStatus()); }
            catch (System.Runtime.InteropServices.ExternalException) { }
        });
        menu.Items.Add(claudeDiagnosticMenuItem);
        var start = new Forms.ToolStripMenuItem("開機啟動") { Checked = IsAutoStartEnabled(), CheckOnClick = false };
        start.Click += (_, _) => { SetAutoStart(!IsAutoStartEnabled()); start.Checked = IsAutoStartEnabled(); };
        menu.Items.Add(start);
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Items.Add("結束", null, (_, _) => Exit());
        tray.ContextMenuStrip = menu;
        tray.MouseClick += (_, e) => { if (e.Button == Forms.MouseButtons.Left) ToggleWindow(); };
        timer.Tick += async (_, _) => await Refresh();
        antigravityDisplayTimer.Tick += (_, _) => Render();
        UpdateSourceControls();
        Render();
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        if (loaded) return;
        RestorePosition();
        loaded = true;
        CardScroll.MaxHeight = Math.Max(120, SystemParameters.WorkArea.Height - 70);
        UpdateSourceControls();
        await Refresh();
    }

    private async Task ToggleSource(MonitorSource source, Forms.ToolStripMenuItem item)
    {
        var enabled = !sourceSettings.IsEnabled(source);
        if (!SaveSourceSettings(sourceSettings.WithEnabled(source, enabled))) return;
        item.Checked = enabled;
        if (!enabled)
        {
            readings.Remove(source);
            if (requests.TryGetValue(source, out var request)) request.Cancel();
            if (source == MonitorSource.Antigravity)
            {
                antigravity = null;
                antigravityQuery?.Cancel();
            }
        }
        UpdateSourceControls();
        Render();
        if (enabled && source != MonitorSource.Antigravity) await RefreshSource(source);
    }

    private void ToggleQuota(QuotaGroup group, Forms.ToolStripMenuItem item)
    {
        var visible = !sourceSettings.IsQuotaVisible(group);
        if (!SaveSourceSettings(sourceSettings.WithQuotaVisible(group, visible))) return;
        item.Checked = visible;
        Render();
    }

    private bool SaveSourceSettings(SourceSettings updated)
    {
        if (!updated.TrySave(sourcesFile))
        {
            tray.ShowBalloonTip(4000, "無法儲存設定", "請確認設定資料夾可以寫入。", Forms.ToolTipIcon.Warning);
            return false;
        }

        sourceSettings = updated;
        return true;
    }

    private void UpdateSourceControls()
    {
        RefreshButton.IsEnabled = refreshMenuItem.Enabled = sourceSettings.AnyAutomaticEnabled;
        antigravityRefreshMenuItem.Available = sourceSettings.Antigravity;
        antigravityRefreshMenuItem.Enabled = sourceSettings.Antigravity && antigravityQuery is null;
        claudeDiagnosticMenuItem.Enabled = sourceSettings.Claude;
        timer.IsEnabled = loaded && sourceSettings.AnyAutomaticEnabled;
        UpdateAntigravityDisplayTimer();
    }

    private void UpdateAntigravityDisplayTimer() =>
        antigravityDisplayTimer.IsEnabled = loaded && sourceSettings.Antigravity && !sourceSettings.AnyAutomaticEnabled &&
            antigravity?.Observed is not null;

    private Task Refresh()
    {
        if (exiting || !sourceSettings.AnyAutomaticEnabled) return Task.CompletedTask;
        Render();
        return Task.WhenAll(Sources.Where(source => source.Source != MonitorSource.Antigravity)
            .Select(source => RefreshSource(source.Source)));
    }

    private async Task RefreshSource(MonitorSource source)
    {
        if (requests.ContainsKey(source)) return;

        // If a source is re-enabled during cancellation, restart after the old request settles.
        while (!exiting && sourceSettings.IsEnabled(source))
        {
            using var request = new CancellationTokenSource();
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(request.Token);
            timeout.CancelAfter(TimeSpan.FromSeconds(30));
            requests.Add(source, request);
            try
            {
                var usage = source switch
                {
                    MonitorSource.Claude => await Task.Run(() => RefreshClaude(timeout.Token, request.Token), request.Token),
                    MonitorSource.Codex => await Task.Run(() => UsageSources.Codex(timeout.Token), request.Token),
                    MonitorSource.Copilot => UsageSources.Copilot(),
                    _ => throw new ArgumentOutOfRangeException(nameof(source))
                };
                if (!request.IsCancellationRequested)
                {
                    readings[source] = usage;
                    Render();
                    return;
                }
            }
            catch (OperationCanceledException) when (request.IsCancellationRequested) { }
            finally { requests.Remove(source); }
        }
    }

    private static async Task<Usage> RefreshClaude(CancellationToken timeout, CancellationToken request)
    {
        var live = await ClaudeLive.Fetch(timeout);
        request.ThrowIfCancellationRequested();
        if (live is not null) return live;
        var local = UsageSources.Claude();
        return local with { Note = $"{ClaudeLive.LastFailure}\n{local.Note}" };
    }

    private void Exit()
    {
        exiting = true;
        timer.Stop();
        antigravityDisplayTimer.Stop();
        antigravityQuery?.Cancel();
        foreach (var request in requests.Values.ToArray()) request.Cancel();
        SavePosition();
        tray.Visible = false;
        tray.Dispose();
        trayIcon.Dispose();
        System.Windows.Application.Current.Shutdown();
    }

    private void Render()
    {
        Cards.Children.Clear();
        if (!sourceSettings.AnyEnabled)
            Cards.Children.Add(new TextBlock { Text = "尚未選擇監控來源", Margin = new Thickness(4, 0, 4, 6), Foreground = Brush("#9AA3AD") });
        foreach (var (source, name, _) in Sources)
        {
            if (!sourceSettings.IsEnabled(source)) continue;
            if (source == MonitorSource.Antigravity)
            {
                Cards.Children.Add(Card(antigravity ?? new Usage(name, null, Array.Empty<Limit>(), null, "等待手動更新"), waiting: false));
                continue;
            }
            var hasReading = readings.TryGetValue(source, out var usage);
            Cards.Children.Add(Card(usage ?? new Usage(name, null, Array.Empty<Limit>(), null, null), waiting: !hasReading));
        }
    }

    private async Task RefreshAntigravity()
    {
        if (exiting || !sourceSettings.Antigravity || antigravityQuery is not null) return;
        using var request = new CancellationTokenSource();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(request.Token);
        timeout.CancelAfter(TimeSpan.FromSeconds(25));
        antigravityQuery = request;
        UpdateSourceControls();
        Render();
        try
        {
            var result = await UsageSources.Antigravity(timeout.Token);
            if (request.IsCancellationRequested) return;
            antigravity = result.Observed is null && antigravity is { Observed: not null }
                ? antigravity with { Note = result.Note, Stale = true }
                : result;
        }
        finally
        {
            antigravityQuery = null;
            if (!exiting)
            {
                UpdateSourceControls();
                Render();
            }
        }
    }
    private Border Card(Usage u, bool waiting)
    {
        var card = new Border { Background = Brush("#181B21"), BorderBrush = Brush("#262A33"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(10), Padding = new Thickness(10,8,10,6), Margin = new Thickness(0,0,0,6) };
        var content = new StackPanel(); card.Child = content;
        var heading = new DockPanel { LastChildFill = false, Margin = new Thickness(0,0,0,5) };
        var isAntigravity = u.Provider == UsageSources.AntigravityProvider;
        if (isAntigravity)
        {
            var refresh = new Button
            {
                Content = "↻", FontSize = 16, Width = 26, Height = 22,
                ToolTip = new ToolTip
                {
                    Content = new TextBlock { Text = "更新 Antigravity 額度", Foreground = (Brush)FindResource("TextBrush") },
                    Background = (Brush)FindResource("CardBrush"),
                    BorderBrush = (Brush)FindResource("MutedBrush")
                },
                IsEnabled = antigravityQuery is null,
                Style = (Style)FindResource("IconButton")
            };
            System.Windows.Automation.AutomationProperties.SetName(refresh, "更新 Antigravity 額度");
            refresh.Click += async (_, _) => await RefreshAntigravity();
            DockPanel.SetDock(refresh, Dock.Right);
            heading.Children.Add(refresh);
        }
        heading.Children.Add(new TextBlock { Text = u.Provider, FontSize = 15, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center });
        var plan = u.Provider == "Claude" ? "Team" : u.Plan;
        if (!string.IsNullOrWhiteSpace(plan))
        {
            var badge = new Border { BorderBrush = Brush("#262A33"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(12), Padding = new Thickness(7,1,7,1), Margin = new Thickness(8,0,0,0) };
            badge.Child = new TextBlock { Text = plan, Foreground = Brush("#9AA3AD"), FontSize = 11, FontWeight = FontWeights.SemiBold };
            DockPanel.SetDock(badge, Dock.Right);
            heading.Children.Add(badge);
        }
        content.Children.Add(heading);
        var visibleLimits = u.Limits.Where(limit => sourceSettings.IsQuotaVisible(limit.Group)).ToArray();
        foreach (var limit in visibleLimits)
        {
            var row = new StackPanel { Margin = new Thickness(0,0,0,5), Opacity = u.Stale ? .5 : 1 };
            var rowHead = new Grid { Margin = new Thickness(0,0,0,5) };
            rowHead.ColumnDefinitions.Add(new ColumnDefinition()); rowHead.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            rowHead.Children.Add(new TextBlock { Text = limit.Label, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0,0,4,0) });
            var expired = limit.Reset is { } reset && reset <= DateTimeOffset.UtcNow;
            var remaining = new TextBlock { Text = expired ? "待更新" : $"剩餘 {Math.Max(0,100-limit.Used):0}%", FontWeight = FontWeights.SemiBold };
            Grid.SetColumn(remaining, 1); rowHead.Children.Add(remaining); row.Children.Add(rowHead);
            var track = new ProgressBar { Height = 8, Minimum = 0, Maximum = 100, Value = expired ? 0 : Math.Clamp(limit.Used, 0, 100), Foreground = Brush(u.Stale || expired ? "#6B7480" : limit.Used >= 90 ? "#F85149" : limit.Used >= 70 ? "#E3A008" : "#3FB950"), Background = Brush("#2A2F39"), BorderThickness = new Thickness(0) };
            track.Template = ProgressTemplate(); row.Children.Add(track);
            row.Children.Add(new TextBlock { Text = ResetText(limit.Reset), FontSize = 12, Foreground = Brush("#9AA3AD"), Margin = new Thickness(0,4,0,0) });
            content.Children.Add(row);
        }
        if (isAntigravity)
        {
            var status = antigravityQuery is not null ? "查詢中…" : u.Note;
            var foreground = Brush(u.Stale ? "#E3A008" : "#9AA3AD");
            if (status is not null)
                content.Children.Add(new TextBlock { Text = status, TextWrapping = TextWrapping.Wrap, FontSize = 12, Foreground = foreground });
            if (u.Observed is { } observed)
            {
                content.Children.Add(new TextBlock
                {
                    Text = $"上次更新 {ElapsedText(DateTimeOffset.UtcNow - observed)}",
                    TextAlignment = TextAlignment.Right,
                    FontSize = 12,
                    Foreground = foreground
                });
            }
        }
        else if (visibleLimits.Length == 0)
        {
            var status = u.Limits.Count > 0 ? "額度已隱藏" : waiting ? "等待查詢…" : u.Observed is not null ? "沒有額度上限或資料" : "尚未連接";
            content.Children.Add(new TextBlock { Text = status, FontSize = 12, Foreground = Brush("#9AA3AD") });
        }
        else if (u.Stale) content.Children.Add(new TextBlock { Text = "資料可能已過期", FontSize = 12, Foreground = Brush("#E3A008") });
        return card;
    }
    private static ControlTemplate ProgressTemplate()
    {
        var outer = new FrameworkElementFactory(typeof(Border)); outer.SetValue(Border.CornerRadiusProperty, new CornerRadius(4)); outer.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(Control.BackgroundProperty)); outer.SetValue(Border.ClipToBoundsProperty, true);
        var grid = new FrameworkElementFactory(typeof(Grid)); grid.Name = "PART_Track"; outer.AppendChild(grid);
        var indicator = new FrameworkElementFactory(typeof(Border)); indicator.Name = "PART_Indicator"; indicator.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(Control.ForegroundProperty)); indicator.SetValue(Border.CornerRadiusProperty, new CornerRadius(4)); indicator.SetValue(FrameworkElement.HorizontalAlignmentProperty, HorizontalAlignment.Left); grid.AppendChild(indicator);
        var template = new ControlTemplate(typeof(ProgressBar)) { VisualTree = outer }; return template;
    }
    private static Brush Brush(string value) => (Brush)new BrushConverter().ConvertFromString(value)!;
    private static System.Drawing.Icon CreateTrayIcon()
    {
        using var stream = typeof(MainWindow).Assembly.GetManifestResourceStream("AiUsageWidget.icon.ico") ?? throw new InvalidOperationException("Application icon is missing.");
        using var icon = new System.Drawing.Icon(stream);
        using var source = icon.ToBitmap();
        int left = source.Width, top = source.Height, right = -1, bottom = -1;
        for (int y = 0; y < source.Height; y++)
            for (int x = 0; x < source.Width; x++)
                if (source.GetPixel(x, y).A >= 32)
                { left = Math.Min(left, x); top = Math.Min(top, y); right = Math.Max(right, x); bottom = Math.Max(bottom, y); }
        if (right < left || bottom < top) return (System.Drawing.Icon)icon.Clone();
        var width = right - left + 1; var height = bottom - top + 1;
        const int size = 64, padding = 0;
        var scale = (double)(size - 2 * padding) / Math.Max(width, height);
        var targetWidth = (float)(width * scale); var targetHeight = (float)(height * scale);
        using var bitmap = new System.Drawing.Bitmap(size, size, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
        using (var graphics = System.Drawing.Graphics.FromImage(bitmap))
        {
            graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
            graphics.DrawImage(source, new System.Drawing.RectangleF((size - targetWidth) / 2, (size - targetHeight) / 2, targetWidth, targetHeight), new System.Drawing.RectangleF(left, top, width, height), System.Drawing.GraphicsUnit.Pixel);
        }
        var handle = bitmap.GetHicon();
        try { using var resized = System.Drawing.Icon.FromHandle(handle); return (System.Drawing.Icon)resized.Clone(); }
        finally { DestroyIcon(handle); }
    }
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool DestroyIcon(IntPtr handle);
    private static string ElapsedText(TimeSpan elapsed)
    {
        if (elapsed.TotalMinutes < 1) return "剛剛";
        if (elapsed.Days > 0) return $"{elapsed.Days} 天前";
        if (elapsed.Hours > 0) return $"{elapsed.Hours} 小時前";
        return $"{elapsed.Minutes} 分鐘前";
    }

    private static string ResetText(DateTimeOffset? date)
    {
        if (date is null) return "重置時間未知";
        var time = date.Value - DateTimeOffset.UtcNow;
        if (time <= TimeSpan.Zero) return "已到重置時間，等待更新";
        if (time.TotalMinutes < 1) return "不到 1 分鐘後重置";
        if (time.TotalDays >= 1) return $"{(int)time.TotalDays} 天 {time.Hours} 小時後重置";
        if (time.TotalHours >= 1) return $"{(int)time.TotalHours} 小時 {time.Minutes} 分後重置";
        return $"{time.Minutes} 分鐘後重置";
    }
    private void ToggleWindow() { if (IsVisible) Hide(); else { Show(); WindowState = WindowState.Normal; Activate(); } }
    private void OnDrag(object sender, MouseButtonEventArgs e)
    {
        if (e.ChangedButton != MouseButton.Left || e.ButtonState != MouseButtonState.Pressed) return;
        for (var element = e.OriginalSource as DependencyObject; element is not null; element = element is Visual or System.Windows.Media.Media3D.Visual3D ? VisualTreeHelper.GetParent(element) : LogicalTreeHelper.GetParent(element))
            if (element is System.Windows.Controls.Primitives.ButtonBase || element is System.Windows.Controls.Primitives.ScrollBar) return;
        DragMove();
        if (loaded) SavePosition();
    }
    private void OnActivated(object? sender, EventArgs e) => Opacity = 1;
    private void OnDeactivated(object? sender, EventArgs e) => Opacity = .72;
    private async void OnRefresh(object sender, RoutedEventArgs e) => await Refresh();
    private void OnHide(object sender, RoutedEventArgs e) => Hide();
    private void OnClosing(object? sender, CancelEventArgs e) { if (!exiting) { e.Cancel = true; Hide(); } }
    private void RestorePosition()
    {
        try
        {
            WindowPosition? position = File.Exists(positionFile) ? JsonSerializer.Deserialize<WindowPosition>(File.ReadAllText(positionFile)) : null;
            // WPF positions are device-independent; use the primary working area for the default and fallback.
            var area = SystemParameters.WorkArea;
            if (position is not null && double.IsFinite(position.Left) && double.IsFinite(position.Top))
            {
                var scale = VisualTreeHelper.GetDpi(this);
                var x = position.Left * scale.DpiScaleX;
                var y = position.Top * scale.DpiScaleY;
                var screen = Forms.Screen.AllScreens.FirstOrDefault(s =>
                    x >= s.WorkingArea.Left - 100 && x < s.WorkingArea.Right - 30 &&
                    y >= s.WorkingArea.Top && y < s.WorkingArea.Bottom - 30);
                if (screen is not null)
                {
                    Left = Math.Min(position.Left, screen.WorkingArea.Right / scale.DpiScaleX - Width);
                    Top = position.Top;
                    return;
                }
            }
            Left = Math.Max(area.Left, area.Right - Width - 16);
            Top = area.Top + 16;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { var area = SystemParameters.WorkArea; Left = area.Right - Width - 16; Top = area.Top + 16; }
    }
    private void SavePosition()
    {
        try { Directory.CreateDirectory(SettingsDirectory); File.WriteAllText(positionFile, JsonSerializer.Serialize(new WindowPosition(Left, Top))); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
    private static bool IsAutoStartEnabled()
    {
        try { using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run"); return key?.GetValue("AiUsageWidget") is string; }
        catch (Exception e) when (e is UnauthorizedAccessException or System.Security.SecurityException) { return false; }
    }
    private static void SetAutoStart(bool enabled)
    {
        try { using var key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run"); if (enabled && Environment.ProcessPath is { } path) key.SetValue("AiUsageWidget", $"\"{path}\""); else key.DeleteValue("AiUsageWidget", false); }
        catch (Exception e) when (e is UnauthorizedAccessException or System.Security.SecurityException or IOException) { }
    }
}
