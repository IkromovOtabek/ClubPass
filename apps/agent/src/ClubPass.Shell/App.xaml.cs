using System.Diagnostics;
using System.Windows;
using System.Windows.Threading;
using ClubPass.Core.Ipc;
using ClubPass.Core.Screen;
using ClubPass.Core.State;

namespace ClubPass.Shell;

/// <summary>
/// Shell: xizmatdan kelgan <see cref="ShellView"/>ni ko'rsatadi. Qulf holatida to'liq ekranli
/// <see cref="LockWindow"/> va klaviatura hook'i; ochiq holatda o'yin ish stoli (<see cref="LauncherWindow"/>)
/// va o'ng burchakdagi doimiy panel (<see cref="SessionWindow"/>: sozlamalar, vaqt, summa, buyurtma, chiqish);
/// qolgan vaqt 30/20/10 daqiqada ovozli ogohlantirish (<see cref="TimeAlerts"/>).
/// </summary>
[System.Diagnostics.CodeAnalysis.SuppressMessage("Design", "CA1001", Justification = "Resurslar ilova bilan birga yashaydi va OnExit'da bo'shatiladi")]
public partial class App : Application
{
    private Mutex? _single;
    private ServiceLink? _link;
    private KeyboardHook? _hook;
    private LockWindow? _lock;
    private SessionWindow? _session;
    private LauncherWindow? _launcher;
    private ShellView _view = new();
    private bool _serviceConnected;
    private PinWindow? _pin;
    private readonly TimeAlerts _alerts = new();
    private ScreenStreamer? _screen;
    private RemoteIndicator? _remoteBadge;
    private bool _wasUnlocked;
    private bool _wasTechMode;

    /// <summary>Hook shu qiymatni o'qiydi (UI oqimidan tashqarida ham)</summary>
    private volatile bool _blockKeys = true;

    /// <summary>Win+P texnik rejim PIN'ini ochadimi (qulf va sessiyada ha, texnik rejimda yo'q)</summary>
    private volatile bool _techHotkeyActive = true;

    /// <summary>Texnik rejimda Ctrl+Shift+P mijoz ekraniga qaytaradimi</summary>
    private volatile bool _techExitHotkeyActive;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        _single = new Mutex(true, @"Local\ClubPass.Shell", out var created);
        if (!created)
        {
            Shutdown();
            return;
        }

        // Kutilmagan xato Shell'ni yopadi — xizmat (watchdog) uni darhol qayta ochadi

        // Shablon ranglari o'zgarishi uchun — oynalardan oldin
        Themes.Init();
        _lock = new LockWindow();
        _lock.TechModeRequested += ShowPin;
        _lock.CodeLoginRequested += code => _ = _link?.SendAsync(ShellMessage.CodeLogin, new CodeLoginData(code));
        _session = new SessionWindow();
        _session.EndRequested += () => _ = _link?.SendAsync(ShellMessage.EndSession);
        _session.TechExitRequested += () => _ = _link?.SendAsync(ShellMessage.TechModeExit);
        _session.GpuPanelRequested += () => _ = _link?.SendAsync(ShellMessage.GpuPanelOpen);
        _session.OrderRequested += order => _ = _link?.SendAsync(ShellMessage.OrderCreate, order);
        _session.ChatOpenChanged += open => _ = _link?.SendAsync(open ? ShellMessage.ChatOpen : ShellMessage.ChatClose);
        _session.ChatSendRequested += msg => _ = _link?.SendAsync(ShellMessage.ChatSend, msg);
        _launcher = new LauncherWindow();

        // Win+P / Ctrl+Shift+P — texnik rejim PIN oynasi (qulf va sessiyada); texnik rejimda
        // Ctrl+Shift+P — mijoz ekraniga qaytish. Win+D — o'yinni yig'ib mijoz ekrani.
        _hook = new KeyboardHook(
            () => _blockKeys,
            () => Dispatcher.BeginInvoke(new Action(OnTechHotkey)),
            () => _techHotkeyActive,
            () => Dispatcher.BeginInvoke(new Action(() => _launcher?.ShowDesktop())),
            () => _techExitHotkeyActive);

        _link = new ServiceLink();
        _link.ViewReceived += v => Dispatcher.BeginInvoke(() => Render(v, _serviceConnected));
        _link.ConnectionChanged += c => Dispatcher.BeginInvoke(() =>
        {
            Render(_view, c);
            // Shell qayta ochilgan bo'lsa xizmat eski "tab ochiq" holatini saqlab qolmasin
            if (c) _ = _link?.SendAsync(_session.IsChatOpen ? ShellMessage.ChatOpen : ShellMessage.ChatClose);
        });
        _link.PinResult += r => Dispatcher.BeginInvoke(() => _pin?.ShowResult(r));
        _link.EndResult += r => Dispatcher.BeginInvoke(() =>
        {
            if (!r.Ok) MessageBox.Show(Texts.Get("session.endFailed"), Texts.Get("confirm.title"));
        });
        _link.CatalogReceived += c => Dispatcher.BeginInvoke(() =>
        {
            _launcher.SetCatalog(c);
            _session.SetCatalog(c);
            _lock.SetCatalog(c);
        });
        _link.OrderResult += r => Dispatcher.BeginInvoke(() => _session.ShowOrderResult(r));
        _link.ChatReceived += c => Dispatcher.BeginInvoke(() => _session.SetChat(c));
        _link.ChatResult += r => Dispatcher.BeginInvoke(() => _session.ShowChatResult(r));
        _link.CodeLoginResult += r => Dispatcher.BeginInvoke(() => _lock.ShowCodeResult(r));
        // Ekran rasmi: UI oqimida olinadi (GDI + WPF kodlash), javob xizmat orqali serverga
        _link.ScreenshotRequested += r => Dispatcher.BeginInvoke(() =>
        {
            var result = ScreenCapture.Capture(r.RequestId);
            _ = _link.SendAsync(ShellMessage.ScreenshotResult, result);
        });
        // Jonli ekran: ffmpeg shu sessiyada ekranni yozadi; kiritish faqat boshqaruv ijarasi bilan
        _remoteBadge = new RemoteIndicator();
        _screen = new ScreenStreamer(
            Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance,
            s => _link?.SendAsync(ShellMessage.ScreenStatus, s) ?? Task.CompletedTask);
        _screen.StateChanged += (active, control) => Dispatcher.BeginInvoke(() => _remoteBadge?.Set(active, control));
        _link.ScreenStreamRequested += p => _screen.Start(p);
        _link.ScreenStopRequested += () => _screen.Stop();
        _link.InputRequested += p =>
        {
            if (_screen.ControlAllowed) RemoteInput.Apply(p.Events);
        };
        _link.Start();

        Render(_view, connected: false);

        // Qulf oynasi doim eng ustda va fokusda bo'lsin (boshqa oyna ochilib qolsa ham)
        var keepOnTop = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        keepOnTop.Tick += (_, _) =>
        {
            if (_lock.IsVisible && _pin is null) _lock.BringToFront();
            _remoteBadge?.BringToFront();
            Taskbar.Enforce();
        };
        keepOnTop.Start();
    }

    private void Render(ShellView view, bool connected)
    {
        _view = view;
        _serviceConnected = connected;
        // Xizmat bilan aloqa yo'q — har doim qulf (fail-closed)
        var locked = !connected || view.IsLocked;
        var techMode = view.Mode == ShellMode.TechMode;
        _blockKeys = locked;
        // Texnik rejimda Win+P ni o'chiramiz (allaqachon ichidamiz); qolgan hamma holatda yoqamiz
        _techHotkeyActive = connected && !techMode;
        _techExitHotkeyActive = connected && techMode;

        Themes.Apply(view.Theme, view.ThemeOptions);
        _lock!.Render(view, connected);
        _session!.Render(view);
        _launcher!.Render(view);
        _alerts.Observe(view);

        // Sessiya tugadi (qulfga qaytdi) — mijoz o'zgartirgan Windows sozlamalari qaytariladi
        if (!connected || view.Mode != ShellMode.Paused)
        {
            if (locked && _wasUnlocked) _session.ResetSettings();
            _wasUnlocked = !locked;
        }
        // Texnik rejimdan chiqildi — ochilgan Windows ish stolini (explorer) yopamiz
        var leftTechMode = _wasTechMode && !techMode;
        // Pusk paneli faqat texnik rejimda (admin uchun haqiqiy ish stoli) ko'rinadi
        Taskbar.SetHidden(!techMode);
        if (leftTechMode) KillExplorer();
        _wasTechMode = techMode;

        if (locked)
        {
            _session.Hide();
            _launcher.Hide();
            if (!_lock.IsVisible) _lock.Show();
            _lock.BringToFront();
        }
        else if (techMode)
        {
            // Texnik rejim: haqiqiy Windows ish stoli. Qopqoqni yashiramiz, explorer'ni
            // ishga tushiramiz (ClubPass.Shell shell bo'lgani uchun o'zi ochilmaydi).
            _pin?.Close();
            _lock.Hide();
            _launcher.Hide();
            EnsureExplorer();
            // Karta faqat birinchi ko'rsatilganda joylashadi — har render'da emas
            // (Topmost kartani har soniya ko'chirish to'laekran o'yinni minimize qiladi)
            if (!_session.IsVisible) { _session.Show(); _session.PlaceInCorner(); }
        }
        else
        {
            _pin?.Close();
            _lock.Hide();
            // Ish stoli o'rnida: DOIM to'liq ekran (o'yin ekran o'lchamini o'zgartirgan bo'lsa ham
            // qayta to'liq qoplaydi). Launcher Topmost emas — o'yin ostida, shuning uchun bu
            // o'yinni fullscreen'dan chiqarmaydi va fokus tortmaydi (Cover faqat o'lcham o'rnatadi).
            _launcher.Cover();
            if (!_launcher.IsVisible) _launcher.Show();
            if (!_session.IsVisible) { _session.Show(); _session.PlaceInCorner(); }
            // Texnik rejimdan qaytganda admin ochib qoldirgan oynalar ostida qolmasin
            if (leftTechMode) _launcher.ShowDesktop();
        }
    }

    private void OnTechHotkey()
    {
        if (_view.Mode == ShellMode.TechMode)
        {
            if (_serviceConnected) _ = _link?.SendAsync(ShellMessage.TechModeExit);
            return;
        }
        ShowPin();
    }

    /// <summary>Texnik rejimda haqiqiy ish stoli bo'lishi uchun explorer'ni ishga tushiradi.
    /// Fonda — UI oqimini band qilmaslik uchun (klaviatura hook'i o'z oqimida bo'lsa ham).</summary>
    private static void EnsureExplorer() => Task.Run(() =>
    {
        try
        {
            if (Process.GetProcessesByName("explorer").Length == 0)
                Process.Start(new ProcessStartInfo("explorer.exe") { UseShellExecute = true });
        }
        catch { /* e'tiborsiz */ }
    });

    /// <summary>Texnik rejimdan chiqishda explorer (taskbar/ish stoli)ni yopadi (fonda).</summary>
    private static void KillExplorer() => Task.Run(() =>
    {
        try
        {
            foreach (var p in Process.GetProcessesByName("explorer"))
            {
                try { p.Kill(); } catch { /* e'tiborsiz */ }
            }
        }
        catch { /* e'tiborsiz */ }
    });

    private void ShowPin()
    {
        if (_pin is not null || !_serviceConnected) return;
        _pin = new PinWindow();
        _pin.Submitted += pin => _ = _link?.SendAsync(ShellMessage.TechModeEnter, new TechModeEnterData(pin));
        _pin.Closed += (_, _) => _pin = null;
        _pin.Show();
        _pin.Activate();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        QuickSettings.Reset();
        Taskbar.SetHidden(false);
        _screen?.Dispose();
        _hook?.Dispose();
        _single?.Dispose();
        base.OnExit(e);
    }
}
