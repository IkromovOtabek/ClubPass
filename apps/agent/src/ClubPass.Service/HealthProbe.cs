using System.Runtime.InteropServices;
using ClubPass.Core.Net;
using ClubPass.Core.Protocol;

namespace ClubPass.Service;

/// <summary>
/// Kompyuter holati `agent.health` uchun: tizim diskidagi bo'sh joy, xotira bandligi, sichqoncha va
/// klaviatura ulanganmi, MAC manzil (Wake-on-LAN uchun). Harorat hozircha yuborilmaydi — ko'p
/// anakartlarda standart WMI orqali ishonchli o'qilmaydi.
///
/// Qurilmalar SetupAPI orqali (hozir ulangan mouse/keyboard device interface'lari) tekshiriladi:
/// xizmat session 0'da ishlaydi, u yerda Raw Input (`GetRawInputDeviceList`) qurilmalarni ko'rmaydi
/// va doim "uzilgan" deb ko'rsatardi.
/// </summary>
internal sealed partial class HealthProbe(ILogger<HealthProbe> log)
{
    /// <summary>GUID_DEVINTERFACE_MOUSE</summary>
    private static readonly Guid MouseInterface = new("378DE44C-56EF-11D1-BC8C-00A0C91EFB8B");

    /// <summary>GUID_DEVINTERFACE_KEYBOARD</summary>
    private static readonly Guid KeyboardInterface = new("884B96C3-56EF-11D1-BC8C-00A0C91EFB8B");

    private const uint DigcfPresent = 0x02;
    private const uint DigcfDeviceInterface = 0x10;
    private static readonly IntPtr InvalidHandle = new(-1);

    private string? _mac;

    public AgentHealthPayload Collect(int? pingMs)
    {
        _mac ??= SafeMac();
        return new AgentHealthPayload(
            _mac,
            CpuTempC: null,
            DiskFreePct: DiskFreePct(),
            RamUsedPct: RamUsedPct(),
            Mouse: HasDevice(MouseInterface),
            Keyboard: HasDevice(KeyboardInterface),
            PingMs: pingMs);
    }

    private string? SafeMac()
    {
        try
        {
            return WakeOnLan.LocalMac();
        }
        catch (Exception e)
        {
            log.LogWarning("MAC aniqlanmadi: {Message}", e.Message);
            return null;
        }
    }

    private static double? DiskFreePct()
    {
        var root = Path.GetPathRoot(Environment.GetFolderPath(Environment.SpecialFolder.System));
        if (string.IsNullOrEmpty(root)) return null;
        var drive = new DriveInfo(root);
        if (!drive.IsReady || drive.TotalSize <= 0) return null;
        return Math.Round(drive.AvailableFreeSpace * 100.0 / drive.TotalSize, 1);
    }

    private static double? RamUsedPct()
    {
        var status = new MemoryStatusEx { dwLength = (uint)Marshal.SizeOf<MemoryStatusEx>() };
        return GlobalMemoryStatusEx(ref status) ? status.dwMemoryLoad : null;
    }

    /// <summary>Shu turdagi hozir ulangan qurilma bormi (null — aniqlab bo'lmadi)</summary>
    private static bool? HasDevice(Guid interfaceClass) => Probe(interfaceClass, out _);

    /// <summary>`ClubPass.Service.exe health` — kompyuterda tekshirish uchun (Win32 xato kodi bilan)</summary>
    public static string Diagnose()
    {
        var mouse = Probe(MouseInterface, out var mouseErr);
        var keyboard = Probe(KeyboardInterface, out var keyboardErr);
        return $"Sichqoncha: {Show(mouse)} (Win32 {mouseErr}), klaviatura: {Show(keyboard)} (Win32 {keyboardErr})";

        static string Show(bool? v) => v switch { true => "bor", false => "yo'q", null => "noma'lum" };
    }

    private static bool? Probe(Guid interfaceClass, out int lastError)
    {
        lastError = 0;
        var set = SetupDiGetClassDevsW(ref interfaceClass, IntPtr.Zero, IntPtr.Zero, DigcfPresent | DigcfDeviceInterface);
        if (set == InvalidHandle || set == IntPtr.Zero)
        {
            lastError = Marshal.GetLastPInvokeError();
            return null;
        }
        try
        {
            var data = new SpDeviceInterfaceData { cbSize = (uint)Marshal.SizeOf<SpDeviceInterfaceData>() };
            if (SetupDiEnumDeviceInterfaces(set, IntPtr.Zero, ref interfaceClass, 0, ref data)) return true;
            lastError = Marshal.GetLastPInvokeError();
            // ERROR_NO_MORE_ITEMS (259) — haqiqatan qurilma yo'q; boshqa xato — aniqlab bo'lmadi
            return lastError == 259 ? false : null;
        }
        finally
        {
            SetupDiDestroyDeviceInfoList(set);
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryStatusEx
    {
        public uint dwLength;
        public uint dwMemoryLoad;
        public ulong ullTotalPhys, ullAvailPhys, ullTotalPageFile, ullAvailPageFile, ullTotalVirtual, ullAvailVirtual, ullAvailExtendedVirtual;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SpDeviceInterfaceData
    {
        public uint cbSize;
        public Guid InterfaceClassGuid;
        public uint Flags;
        public IntPtr Reserved;
    }

    [LibraryImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool GlobalMemoryStatusEx(ref MemoryStatusEx buffer);

    [LibraryImport("setupapi.dll", SetLastError = true)]
    private static partial IntPtr SetupDiGetClassDevsW(ref Guid classGuid, IntPtr enumerator, IntPtr hwndParent, uint flags);

    [LibraryImport("setupapi.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SetupDiEnumDeviceInterfaces(
        IntPtr deviceInfoSet, IntPtr deviceInfoData, ref Guid interfaceClassGuid, uint memberIndex, ref SpDeviceInterfaceData data);

    [LibraryImport("setupapi.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SetupDiDestroyDeviceInfoList(IntPtr deviceInfoSet);
}
