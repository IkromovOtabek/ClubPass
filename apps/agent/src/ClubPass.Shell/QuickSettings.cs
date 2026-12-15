using System.Runtime.InteropServices;

namespace ClubPass.Shell;

/// <summary>
/// Panel sozlamalari — haqiqiy Windows sozlamalarini o'zgartiradi (ovoz, mikrofon, sichqoncha, yorqinlik,
/// ekran chastotasi/o'lchami — QuickSettings.Display.cs, klaviatura tili). O'zgarishlar ro'yxatga (registry) yozilmaydi; birinchi o'zgarishdan oldingi qiymatlar
/// eslab qolinadi va sessiya tugaganda <see cref="Reset"/> bilan qaytariladi (keyingi mijoz uchun).
/// Har bir amal xatoga chidamli: qurilma bo'lmasa — jim o'tib ketadi.
/// </summary>
internal static partial class QuickSettings
{
    private const uint SpiGetMouseSpeed = 0x70;
    private const uint SpiSetMouseSpeed = 0x71;
    private const uint SpiSetDefaultInputLang = 0x5A;
    private const uint SpifSendChange = 0x02;
    private const uint KlfActivate = 0x01;
    private const uint WmInputLangChangeRequest = 0x50;
    private static readonly IntPtr HwndBroadcast = new(0xFFFF);

    /// <summary>Klaviatura tillari: ko'rinadigan kod → KLID</summary>
    public static readonly (string Code, string Klid)[] Layouts =
    [
        ("EN", "00000409"),
        ("RU", "00000419"),
        ("UZ", "00000443"),
    ];

    private static int? _origMouseSpeed;
    private static uint? _origDoubleClick;
    private static bool? _origSwap;
    private static bool _gammaChanged;
    private static float? _origVolume;
    private static bool? _origMute;
    private static bool? _origMicMute;
    private static string? _origOutputId;

    // ---------- Ovoz ----------

    public static float? Volume
    {
        get => WithSpeaker(v =>
        {
            v.GetMasterVolumeLevelScalar(out var l);
            return (float?)l;
        });
        set
        {
            if (value is not { } level) return;
            WithSpeaker(v =>
            {
                if (_origVolume is null)
                {
                    v.GetMasterVolumeLevelScalar(out var o);
                    _origVolume = o;
                }
                var ctx = Guid.Empty;
                v.SetMasterVolumeLevelScalar(Math.Clamp(level, 0f, 1f), ref ctx);
                return (float?)level;
            });
        }
    }

    public static bool? Muted
    {
        get => WithSpeaker(v =>
        {
            v.GetMute(out var m);
            return (bool?)m;
        });
        set
        {
            if (value is not { } mute) return;
            WithSpeaker(v =>
            {
                if (_origMute is null)
                {
                    v.GetMute(out var o);
                    _origMute = o;
                }
                var ctx = Guid.Empty;
                v.SetMute(mute, ref ctx);
                return (bool?)mute;
            });
        }
    }

    public static bool? MicMuted
    {
        get => WithEndpoint(DataFlowCapture, v =>
        {
            v.GetMute(out var m);
            return (bool?)m;
        });
        set
        {
            if (value is not { } mute) return;
            WithEndpoint(DataFlowCapture, v =>
            {
                if (_origMicMute is null)
                {
                    v.GetMute(out var o);
                    _origMicMute = o;
                }
                var ctx = Guid.Empty;
                v.SetMute(mute, ref ctx);
                return (bool?)mute;
            });
        }
    }

    // ---------- Sichqoncha ----------

    /// <summary>1..20 (Windows standarti 10)</summary>
    public static int MouseSpeed
    {
        get
        {
            var speed = 10;
            return SystemParametersInfoGet(SpiGetMouseSpeed, 0, ref speed, 0) ? speed : 10;
        }
        set
        {
            _origMouseSpeed ??= MouseSpeed;
            SystemParametersInfoSet(SpiSetMouseSpeed, 0, new IntPtr(Math.Clamp(value, 1, 20)), SpifSendChange);
        }
    }

    /// <summary>Ikki marta bosish oralig'i, ms (200..900; standart 500)</summary>
    public static int DoubleClickMs
    {
        get => (int)GetDoubleClickTime();
        set
        {
            _origDoubleClick ??= GetDoubleClickTime();
            SetDoubleClickTime((uint)Math.Clamp(value, 200, 900));
        }
    }

    public static bool ButtonsSwapped
    {
        get => GetSystemMetrics(23) != 0; // SM_SWAPBUTTON
        set
        {
            _origSwap ??= ButtonsSwapped;
            SwapMouseButton(value);
        }
    }

    // ---------- Yorqinlik (gamma) ----------

    /// <summary>0.4..1.0 — videokarta gamma jadvali orqali (monitor yorqinligi emas, hamma monitorda ishlaydi)</summary>
    public static void SetBrightness(double level)
    {
        var k = Math.Clamp(level, 0.4, 1.0);
        var ramp = new ushort[3 * 256];
        for (var i = 0; i < 256; i++)
        {
            var v = (ushort)Math.Min(65535, i * 256 * k + 0.5);
            ramp[i] = v;
            ramp[256 + i] = v;
            ramp[512 + i] = v;
        }
        ApplyRamp(ramp);
        _gammaChanged = Math.Abs(k - 1.0) > 0.001;
    }

    private static void ApplyRamp(ushort[] ramp)
    {
        var dc = GetDC(IntPtr.Zero);
        if (dc == IntPtr.Zero) return;
        try
        {
            SetDeviceGammaRamp(dc, ramp);
        }
        finally
        {
            _ = ReleaseDC(IntPtr.Zero, dc);
        }
    }

    // ---------- Klaviatura ----------

    public static void SetLayout(string klid)
    {
        var hkl = LoadKeyboardLayout(klid, KlfActivate);
        if (hkl == IntPtr.Zero) return;
        // Yangi oynalar uchun standart va ochiq oynalarga so'rov
        var h = hkl;
        SystemParametersInfoRef(SpiSetDefaultInputLang, 0, ref h, SpifSendChange);
        PostMessage(HwndBroadcast, WmInputLangChangeRequest, IntPtr.Zero, hkl);
    }

    /// <summary>Joriy tartib kodi (EN/RU/UZ) yoki null</summary>
    public static string? CurrentLayout()
    {
        var lang = (long)GetKeyboardLayout(0) & 0xFFFF;
        return lang switch
        {
            0x0409 => "EN",
            0x0419 => "RU",
            0x0443 => "UZ",
            _ => null,
        };
    }

    // ---------- Ovoz chiqishi (naushnik / kolonka) ----------

    /// <summary>Faol ovoz chiqish qurilmalari (naushnik, kolonka, monitor…)</summary>
    public static IReadOnlyList<AudioOutput> Outputs()
    {
        var list = new List<AudioOutput>();
        object? enumerator = null;
        IMMDeviceCollection? devices = null;
        try
        {
            enumerator = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"))!);
            ((IMMDeviceEnumerator)enumerator!).EnumAudioEndpoints(DataFlowRender, 1 /* DEVICE_STATE_ACTIVE */, out devices);
            devices.GetCount(out var count);
            for (uint i = 0; i < count; i++)
            {
                IMMDevice? device = null;
                try
                {
                    devices.Item(i, out device);
                    device.GetId(out var id);
                    var (name, formFactor) = ReadNameAndFormFactor(device);
                    list.Add(new AudioOutput(id, name ?? id, formFactor is 3 or 5));
                }
                catch (Exception)
                {
                    // bitta qurilma o'qilmasa — qolganlari ko'rsatiladi
                }
                finally
                {
                    if (device is not null) Marshal.ReleaseComObject(device);
                }
            }
        }
        catch (Exception)
        {
            // Core Audio ishlamasa — ro'yxat bo'sh, qator ko'rsatilmaydi
        }
        finally
        {
            if (devices is not null) Marshal.ReleaseComObject(devices);
            if (enumerator is not null) Marshal.ReleaseComObject(enumerator);
        }
        return list;
    }

    /// <summary>Hozirgi standart ovoz chiqishi (id)</summary>
    public static string? CurrentOutputId()
    {
        object? enumerator = null;
        IMMDevice? device = null;
        try
        {
            enumerator = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"))!);
            ((IMMDeviceEnumerator)enumerator!).GetDefaultAudioEndpoint(DataFlowRender, 1 /* eMultimedia */, out device);
            device.GetId(out var id);
            return id;
        }
        catch (Exception)
        {
            return null;
        }
        finally
        {
            if (device is not null) Marshal.ReleaseComObject(device);
            if (enumerator is not null) Marshal.ReleaseComObject(enumerator);
        }
    }

    /// <summary>Standart ovoz chiqishini almashtirish (barcha rollar: konsol, multimedia, aloqa)</summary>
    public static bool SetOutput(string id)
    {
        _origOutputId ??= CurrentOutputId();
        return SetDefaultOutput(id);
    }

    private static bool SetDefaultOutput(string id)
    {
        object? policy = null;
        try
        {
            policy = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9"))!);
            var config = (IPolicyConfig)policy!;
            var ok = true;
            for (var role = 0; role < 3; role++) ok &= config.SetDefaultEndpoint(id, role) >= 0;
            return ok;
        }
        catch (Exception)
        {
            return false;
        }
        finally
        {
            if (policy is not null) Marshal.ReleaseComObject(policy);
        }
    }

    private static (string? Name, uint? FormFactor) ReadNameAndFormFactor(IMMDevice device)
    {
        IPropertyStore? store = null;
        try
        {
            device.OpenPropertyStore(0 /* STGM_READ */, out store);
            var nameKey = new PropertyKey(new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), 14);
            var formKey = new PropertyKey(new Guid("1DA5D803-D492-4EDD-8C23-E0C0FFEE7F0E"), 0);
            string? name = null;
            uint? form = null;
            if (store.GetValue(ref nameKey, out var nameVar) >= 0)
            {
                if (nameVar.Type == 31 /* VT_LPWSTR */) name = Marshal.PtrToStringUni(nameVar.Pointer);
                PropVariantClear(ref nameVar);
            }
            if (store.GetValue(ref formKey, out var formVar) >= 0)
            {
                if (formVar.Type == 19 /* VT_UI4 */) form = unchecked((uint)formVar.Pointer.ToInt64());
                PropVariantClear(ref formVar);
            }
            return (name, form);
        }
        catch (Exception)
        {
            return (null, null);
        }
        finally
        {
            if (store is not null) Marshal.ReleaseComObject(store);
        }
    }

    // ---------- Qaytarish ----------

    /// <summary>Sessiya tugadi — barcha o'zgarishlarni dastlabki holatga qaytarish</summary>
    public static void Reset()
    {
        Try(() =>
        {
            if (_origMouseSpeed is { } s) SystemParametersInfoSet(SpiSetMouseSpeed, 0, new IntPtr(s), SpifSendChange);
        });
        Try(() =>
        {
            if (_origDoubleClick is { } d) SetDoubleClickTime(d);
        });
        Try(() =>
        {
            if (_origSwap is { } w) SwapMouseButton(w);
        });
        Try(() =>
        {
            if (_gammaChanged) SetBrightness(1.0);
        });
        Try(() =>
        {
            if (_origVolume is { } v) Volume = v;
            if (_origMute is { } m) Muted = m;
            if (_origMicMute is { } mm) MicMuted = mm;
        });
        Try(() =>
        {
            if (_origOutputId is { } o && o != CurrentOutputId()) SetDefaultOutput(o);
        });
        Try(ResetDisplay);
        _origMouseSpeed = null;
        _origDoubleClick = null;
        _origSwap = null;
        _gammaChanged = false;
        _origVolume = null;
        _origMute = null;
        _origMicMute = null;
        _origOutputId = null;
    }

    private static void Try(Action a)
    {
        try
        {
            a();
        }
        catch (Exception)
        {
            // sozlama qaytmasa ham qulflash davom etadi
        }
    }

    // ---------- Core Audio (COM) ----------

    private const int DataFlowRender = 0;
    private const int DataFlowCapture = 1;

    private static T? WithSpeaker<T>(Func<IAudioEndpointVolume, T?> f) => WithEndpoint(DataFlowRender, f);

    private static T? WithEndpoint<T>(int flow, Func<IAudioEndpointVolume, T?> f)
    {
        object? enumerator = null;
        IMMDevice? device = null;
        object? volume = null;
        try
        {
            enumerator = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"))!);
            ((IMMDeviceEnumerator)enumerator!).GetDefaultAudioEndpoint(flow, 1 /* eMultimedia */, out device);
            var iid = typeof(IAudioEndpointVolume).GUID;
            device.Activate(ref iid, 0x17 /* CLSCTX_ALL */, IntPtr.Zero, out volume);
            return f((IAudioEndpointVolume)volume);
        }
        catch (Exception)
        {
            return default;
        }
        finally
        {
            if (volume is not null) Marshal.ReleaseComObject(volume);
            if (device is not null) Marshal.ReleaseComObject(device);
            if (enumerator is not null) Marshal.ReleaseComObject(enumerator);
        }
    }

    [ComImport]
    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDeviceEnumerator
    {
        void EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);

        void GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    }

    [ComImport]
    [Guid("D666063F-1587-4E43-81F1-B948E807363F")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDevice
    {
        void Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);

        void OpenPropertyStore(int access, out IPropertyStore store);

        void GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);

        void GetState(out int state);
    }

    [ComImport]
    [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDeviceCollection
    {
        void GetCount(out uint count);

        void Item(uint index, out IMMDevice device);
    }

    [ComImport]
    [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IPropertyStore
    {
        void GetCount(out uint count);

        void GetAt(uint index, out PropertyKey key);

        [PreserveSig]
        int GetValue(ref PropertyKey key, out PropVariant value);
    }

    /// <summary>
    /// Hujjatlanmagan, lekin Windows 7–11'da barqaror interfeys (SoundSwitch, EarTrumpet ishlatadi):
    /// standart ovoz qurilmasini almashtiradi. Faqat SetDefaultEndpoint chaqiriladi, qolganlari vtable tartibi uchun.
    /// </summary>
    [ComImport]
    [Guid("F8679F50-850A-41CF-9C72-430F290290C8")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IPolicyConfig
    {
        [PreserveSig] int GetMixFormat(IntPtr a, IntPtr b);

        [PreserveSig] int GetDeviceFormat(IntPtr a, int b, IntPtr c);

        [PreserveSig] int ResetDeviceFormat(IntPtr a);

        [PreserveSig] int SetDeviceFormat(IntPtr a, IntPtr b, IntPtr c);

        [PreserveSig] int GetProcessingPeriod(IntPtr a, int b, IntPtr c, IntPtr d);

        [PreserveSig] int SetProcessingPeriod(IntPtr a, IntPtr b);

        [PreserveSig] int GetShareMode(IntPtr a, IntPtr b);

        [PreserveSig] int SetShareMode(IntPtr a, IntPtr b);

        [PreserveSig] int GetPropertyValue(IntPtr a, IntPtr b, IntPtr c);

        [PreserveSig] int SetPropertyValue(IntPtr a, IntPtr b, IntPtr c);

        [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string deviceId, int role);
    }

    [StructLayout(LayoutKind.Sequential)]
    internal struct PropertyKey(Guid formatId, int propertyId)
    {
        public Guid FormatId = formatId;
        public int PropertyId = propertyId;
    }

    /// <summary>PROPVARIANT (faqat VT_LPWSTR va VT_UI4 o'qiladi)</summary>
    [StructLayout(LayoutKind.Sequential)]
    internal struct PropVariant
    {
        public ushort Type;
        public ushort Reserved1;
        public ushort Reserved2;
        public ushort Reserved3;
        public IntPtr Pointer;
        public IntPtr Pointer2;
    }

    [LibraryImport("ole32.dll")]
    private static partial int PropVariantClear(ref PropVariant value);

    [ComImport]
    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioEndpointVolume
    {
        void RegisterControlChangeNotify(IntPtr notify);

        void UnregisterControlChangeNotify(IntPtr notify);

        void GetChannelCount(out uint count);

        void SetMasterVolumeLevel(float levelDb, ref Guid context);

        void SetMasterVolumeLevelScalar(float level, ref Guid context);

        void GetMasterVolumeLevel(out float levelDb);

        void GetMasterVolumeLevelScalar(out float level);

        void SetChannelVolumeLevel(uint channel, float levelDb, ref Guid context);

        void SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);

        void GetChannelVolumeLevel(uint channel, out float levelDb);

        void GetChannelVolumeLevelScalar(uint channel, out float level);

        void SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);

        void GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    // ---------- Win32 ----------

    [LibraryImport("user32.dll", EntryPoint = "SystemParametersInfoW")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SystemParametersInfoGet(uint action, uint param, ref int value, uint winIni);

    [LibraryImport("user32.dll", EntryPoint = "SystemParametersInfoW")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SystemParametersInfoSet(uint action, uint param, IntPtr value, uint winIni);

    [LibraryImport("user32.dll", EntryPoint = "SystemParametersInfoW")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SystemParametersInfoRef(uint action, uint param, ref IntPtr value, uint winIni);

    [LibraryImport("user32.dll")]
    private static partial uint GetDoubleClickTime();

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SetDoubleClickTime(uint ms);

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SwapMouseButton([MarshalAs(UnmanagedType.Bool)] bool swap);

    [LibraryImport("user32.dll")]
    private static partial int GetSystemMetrics(int index);

    [LibraryImport("user32.dll")]
    private static partial IntPtr GetDC(IntPtr hwnd);

    [LibraryImport("user32.dll")]
    private static partial int ReleaseDC(IntPtr hwnd, IntPtr dc);

    [LibraryImport("gdi32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SetDeviceGammaRamp(IntPtr dc, [In] ushort[] ramp);

    [LibraryImport("user32.dll", EntryPoint = "LoadKeyboardLayoutW", StringMarshalling = StringMarshalling.Utf16)]
    private static partial IntPtr LoadKeyboardLayout(string klid, uint flags);

    [LibraryImport("user32.dll")]
    private static partial IntPtr GetKeyboardLayout(uint threadId);

    [LibraryImport("user32.dll", EntryPoint = "PostMessageW")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
}

/// <summary>Ovoz chiqish qurilmasi; IsHeadphones — naushnik/garnitura (form factor 3/5)</summary>
internal sealed record AudioOutput(string Id, string Name, bool IsHeadphones);
