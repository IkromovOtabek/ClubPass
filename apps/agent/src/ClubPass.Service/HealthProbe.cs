using System.Runtime.InteropServices;
using ClubPass.Core.Net;
using ClubPass.Core.Protocol;

namespace ClubPass.Service;

/// <summary>
/// Kompyuter holati `agent.health` uchun: tizim diskidagi bo'sh joy, xotira bandligi, sichqoncha va
/// klaviatura ulanganmi, MAC manzil (Wake-on-LAN uchun). Harorat hozircha yuborilmaydi — ko'p
/// anakartlarda standart WMI orqali ishonchli o'qilmaydi.
///
/// Qurilmalar SetupAPI orqali — Mouse va Keyboard qurilma sinflarining hozir ulangan a'zolari
/// (`Get-PnpDevice -Class Mouse,Keyboard -PresentOnly` bilan bir xil). Raw Input xizmatda (session 0)
/// qurilmalarni ko'rmaydi; interfeys ro'yxati (GUID_DEVINTERFACE_*) esa ba'zi kompyuterlarda bo'sh keladi.
/// </summary>
internal sealed partial class HealthProbe(ILogger<HealthProbe> log, SystemPolicy policy)
{
    /// <summary>GUID_DEVCLASS_MOUSE</summary>
    private static readonly Guid MouseClass = new("4D36E96F-E325-11CE-BFC1-08002BE10318");

    /// <summary>GUID_DEVCLASS_KEYBOARD</summary>
    private static readonly Guid KeyboardClass = new("4D36E96B-E325-11CE-BFC1-08002BE10318");

    private const uint DigcfPresent = 0x02;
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
            Mouse: HasDevice(MouseClass),
            Keyboard: HasDevice(KeyboardClass),
            PingMs: pingMs,
            AdminSession: policy.AdminSession);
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
    private static bool? HasDevice(Guid deviceClass) => Probe(deviceClass, out _);

    /// <summary>`ClubPass.Service.exe health` — kompyuterda tekshirish uchun (Win32 xato kodi bilan)</summary>
    public static string Diagnose()
    {
        var mouse = Probe(MouseClass, out var mouseErr);
        var keyboard = Probe(KeyboardClass, out var keyboardErr);
        return $"Sichqoncha: {Show(mouse)} (Win32 {mouseErr}), klaviatura: {Show(keyboard)} (Win32 {keyboardErr})";

        static string Show(bool? v) => v switch { true => "bor", false => "yo'q", null => "noma'lum" };
    }

    private static bool? Probe(Guid deviceClass, out int lastError)
    {
        lastError = 0;
        var set = SetupDiGetClassDevsW(ref deviceClass, IntPtr.Zero, IntPtr.Zero, DigcfPresent);
        if (set == InvalidHandle || set == IntPtr.Zero)
        {
            lastError = Marshal.GetLastPInvokeError();
            return null;
        }
        try
        {
            var data = new SpDevInfoData { cbSize = (uint)Marshal.SizeOf<SpDevInfoData>() };
            if (SetupDiEnumDeviceInfo(set, 0, ref data)) return true;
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
    private struct SpDevInfoData
    {
        public uint cbSize;
        public Guid ClassGuid;
        public uint DevInst;
        public IntPtr Reserved;
    }

    [LibraryImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool GlobalMemoryStatusEx(ref MemoryStatusEx buffer);

    [LibraryImport("setupapi.dll", SetLastError = true)]
    private static partial IntPtr SetupDiGetClassDevsW(ref Guid classGuid, IntPtr enumerator, IntPtr hwndParent, uint flags);

    [LibraryImport("setupapi.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SetupDiEnumDeviceInfo(IntPtr deviceInfoSet, uint memberIndex, ref SpDevInfoData data);

    [LibraryImport("setupapi.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool SetupDiDestroyDeviceInfoList(IntPtr deviceInfoSet);
}
