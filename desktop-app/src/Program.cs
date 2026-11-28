using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using WebView2Control = Microsoft.Web.WebView2.WinForms.WebView2;

namespace JiaCinema
{
    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            try { Application.SetHighDpiMode(HighDpiMode.PerMonitorV2); }
            catch { /* 老系统忽略 */ }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
        }
    }

    public class MainForm : Form
    {
        private readonly WebView2Control wv;
        private readonly string startUrl;
        private readonly string cfgDir;

        private bool fullscreen;        // 壳当前是否处于全屏（网页触发或 F11）
        private bool fsSourceWeb;       // 本次全屏是否由网页内视频全屏触发
        private FormBorderStyle oldBorder;
        private FormWindowState oldState;
        private Rectangle fsRestore = new Rectangle(100, 100, 1280, 800);  // 全屏前的窗口位置

        private Timer retryTimer;
        private bool offline;          // 当前处于「连不上」状态
        private bool showingOffline;   // 正在显示离线页（忽略这次导航成功回调）
        private Rectangle lastNormal = new Rectangle(100, 100, 1280, 800);  // 非最大化时的窗口位置

        public MainForm()
        {
            Text = "吾家影院";
            Width = 1280;
            Height = 800;
            MinimumSize = new Size(880, 540);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.White;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); }
            catch { /* 取不到图标不影响使用 */ }

            startUrl = ResolveStartUrl();
            cfgDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "JiaCinema");

            wv = new WebView2Control();
            wv.Dock = DockStyle.Fill;
            Controls.Add(wv);

            Load += OnLoaded;
            FormClosing += OnClosing;
        }

        // ---------------- 启动 ----------------

        private async void OnLoaded(object sender, EventArgs e)
        {
            RestoreWindowState();

            string udf = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "JiaCinema", "WebView2");
            try
            {
                Directory.CreateDirectory(udf);
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, udf, null);
                await wv.EnsureCoreWebView2Async(env);
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "无法初始化 WebView2 运行时。\r\n\r\n" +
                    "Windows 10/11 一般自带该组件；若提示缺失，请安装「Microsoft Edge WebView2 Runtime」后重试。\r\n\r\n" +
                    ex.Message,
                    "吾家影院", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
                return;
            }

            CoreWebView2 core = wv.CoreWebView2;

            core.DocumentTitleChanged += delegate
            {
                string t = core.DocumentTitle;
                Text = string.IsNullOrEmpty(t) ? "吾家影院" : t;
            };

            // 站内 target=_blank / window.open 不弹新窗，直接在本窗口打开
            core.NewWindowRequested += delegate(object s2, CoreWebView2NewWindowRequestedEventArgs a2)
            {
                a2.Handled = true;
                try { wv.Source = new Uri(a2.Uri); } catch { /* 非法地址忽略 */ }
            };

            core.WebMessageReceived += delegate(object s2, CoreWebView2WebMessageReceivedEventArgs a2)
            {
                string msg = null;
                try { msg = a2.TryGetWebMessageAsString(); } catch { /* 非字符串消息 */ }
                if (msg == "retry") GoOnline();
            };

            // 网页内视频全屏（requestFullscreen）：WebView2 会抛事件，壳负责把窗口变成
            // 无边框真全屏盖住任务栏；不接这个事件，视频只能在窗口里撑满，任务栏露在外面
            core.ContainsFullScreenElementChanged += (s2, a2) =>
            {
                if (core.ContainsFullScreenElement) EnterShellFullscreen(true);
                else if (fsSourceWeb) ExitShellFullscreen();
            };

            wv.NavigationCompleted += OnNavigationCompleted;
            wv.Source = new Uri(startUrl);
        }

        // ---------------- 连不上 → 离线页 + 自动重试 ----------------

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (showingOffline)
            {
                // 离线页自身加载完成，不代表服务恢复
                showingOffline = false;
                return;
            }

            if (e.IsSuccess)
            {
                SetOffline(false);
                return;
            }

            SetOffline(true);
            ShowOfflinePage();
        }

        private void SetOffline(bool on)
        {
            offline = on;
            if (on)
            {
                if (retryTimer == null)
                {
                    retryTimer = new Timer();
                    retryTimer.Interval = 12000;
                    retryTimer.Tick += delegate { if (offline) GoOnline(); };
                }
                retryTimer.Start();
            }
            else if (retryTimer != null)
            {
                retryTimer.Stop();
            }
        }

        private void ShowOfflinePage()
        {
            string html;
            try
            {
                Assembly asm = typeof(MainForm).Assembly;
                using (Stream s = asm.GetManifestResourceStream("offline.html"))
                {
                    if (s == null) throw new InvalidOperationException("内置离线页缺失");
                    using (StreamReader r = new StreamReader(s, System.Text.Encoding.UTF8))
                    {
                        html = r.ReadToEnd();
                    }
                }
            }
            catch
            {
                html = "<!doctype html><meta charset=\"utf-8\"><body style=\"font-family:sans-serif;padding:40px\">"
                     + "<h2>影院服务连不上</h2><p>请确认电脑上的 start.bat 正在运行。</p></body>";
            }

            html = html.Replace("__TARGET__", startUrl);
            showingOffline = true;
            wv.NavigateToString(html);
        }

        private void GoOnline()
        {
            if (retryTimer != null) retryTimer.Stop();
            showingOffline = false;
            offline = false;
            try { wv.Source = new Uri(startUrl); }
            catch { /* 地址非法时保持离线页 */ }
        }

        // ---------------- 快捷键 ----------------

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            CoreWebView2 core = wv.CoreWebView2;

            if (keyData == Keys.F11)
            {
                if (fullscreen)
                {
                    // F11 退出时若网页还在 HTML 全屏里，一并让它退出，避免两边状态错位
                    if (fsSourceWeb && core != null)
                    {
                        try { core.ExecuteScriptAsync("document.exitFullscreen && document.exitFullscreen()"); } catch { }
                    }
                    ExitShellFullscreen();
                }
                else
                {
                    EnterShellFullscreen(false);
                }
                return true;
            }
            // ESC：只在壳自己触发的全屏（F11）里拦截；网页全屏时放行给 WebView2，
            // 让内核自然退出 HTML 全屏，再由 ContainsFullScreenElementChanged 收尾
            if (keyData == Keys.Escape && fullscreen && !fsSourceWeb)
            {
                ToggleFullscreen();
                return true;
            }
            if (keyData == (Keys.Control | Keys.R))
            {
                if (core != null) core.Reload();
                return true;
            }
            if (keyData == (Keys.Alt | Keys.Left))
            {
                if (core != null && core.CanGoBack) core.GoBack();
                return true;
            }
            if (keyData == (Keys.Alt | Keys.Right))
            {
                if (core != null && core.CanGoForward) core.GoForward();
                return true;
            }
            return base.ProcessCmdKey(ref msg, keyData);
        }

        private void ToggleFullscreen()
        {
            if (!fullscreen) EnterShellFullscreen(false);
            else ExitShellFullscreen();
        }

        // 真全屏：无边框 + 覆盖整块物理屏幕（含任务栏区域）+ 置顶压住任务栏。
        // 注意 WindowState=Maximized 只占工作区（任务栏露在外面），必须直接设 Bounds。
        private void EnterShellFullscreen(bool fromWeb)
        {
            if (fullscreen) return;
            oldBorder = FormBorderStyle;
            oldState = WindowState;
            fsRestore = (WindowState == FormWindowState.Normal) ? Bounds : lastNormal;

            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Normal;
            Bounds = Screen.FromControl(this).Bounds;
            TopMost = true;   // 置顶：任务栏压在窗口下面
            fullscreen = true;
            fsSourceWeb = fromWeb;
        }

        private void ExitShellFullscreen()
        {
            if (!fullscreen) return;
            TopMost = false;
            FormBorderStyle = oldBorder;
            if (oldState == FormWindowState.Maximized) WindowState = FormWindowState.Maximized;
            else Bounds = fsRestore;
            fullscreen = false;
            fsSourceWeb = false;
        }

        // ---------------- 设置：服务地址 / 窗口位置记忆 ----------------

        private static string ResolveStartUrl()
        {
            try
            {
                string p = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "server-url.txt");
                if (File.Exists(p))
                {
                    foreach (string raw in File.ReadAllLines(p))
                    {
                        string s = raw.Trim();
                        if (s.Length > 0 && !s.StartsWith("#")) return s;
                    }
                }
            }
            catch { /* 配置读不了就用默认 */ }
            // 默认走局域网地址：本机和其他设备都指向同一台服务器
            return "http://192.168.10.3:8767/";
        }

        private string BoundsFile
        {
            get { return Path.Combine(cfgDir, "window.txt"); }
        }

        private void RestoreWindowState()
        {
            try
            {
                if (!File.Exists(BoundsFile)) return;
                string[] parts = File.ReadAllText(BoundsFile).Split(',');
                if (parts.Length < 5) return;

                int l = int.Parse(parts[0]);
                int t = int.Parse(parts[1]);
                int w = int.Parse(parts[2]);
                int h = int.Parse(parts[3]);
                bool max = parts[4].Trim() == "max";

                if (w >= MinimumSize.Width && h >= MinimumSize.Height)
                {
                    // 防止上次在已拔掉的显示器上，窗口跑到屏幕外
                    Rectangle r = new Rectangle(l, t, w, h);
                    bool visible = false;
                    foreach (Screen sc in Screen.AllScreens)
                    {
                        if (Rectangle.Intersect(sc.WorkingArea, r).Width > 120) { visible = true; break; }
                    }
                    if (visible)
                    {
                        StartPosition = FormStartPosition.Manual;
                        Bounds = r;
                        lastNormal = r;
                    }
                }
                if (max) WindowState = FormWindowState.Maximized;
            }
            catch { /* 配置损坏就按默认居中 */ }
        }

        private void SaveBounds()
        {
            try
            {
                Directory.CreateDirectory(cfgDir);
                string state = WindowState == FormWindowState.Maximized ? "max" : "normal";
                File.WriteAllText(BoundsFile,
                    lastNormal.Left + "," + lastNormal.Top + "," + lastNormal.Width + "," + lastNormal.Height + "," + state);
            }
            catch { /* 保存失败不影响使用 */ }
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (WindowState == FormWindowState.Normal && Width > 0 && Height > 0) lastNormal = Bounds;
        }

        protected override void OnLocationChanged(EventArgs e)
        {
            base.OnLocationChanged(e);
            if (WindowState == FormWindowState.Normal && Width > 0 && Height > 0) lastNormal = Bounds;
        }

        private void OnClosing(object sender, FormClosingEventArgs e)
        {
            if (retryTimer != null) retryTimer.Stop();
            SaveBounds();
        }
    }
}
