using System.Runtime.InteropServices;
using ClubPass.Core.Net;
using ClubPass.Core.Protocol;

namespace ClubPass.Service;

/// <summary>
/// Kompyuter holati `agent.health` uchun: tizim diskidagi bo'sh joy, xotira bandligi, sichqoncha va
/// klaviatura ulanganmi (Raw Input qurilmalari), MAC manzil (Wake-on-LAN uchun). Harorat hozircha
/// yuborilmaydi — ko'p anakartlarda standart WMI orqali ishonchli o'qilmaydi.
/// </summary>
internal sealed partial class HealthProbe(ILogger<HealthProbe> log)
{
    private const uint RimTypeMouse = 0;
    private const uint RimTypeKeyboard = 1;

    private string? _mac;

    public AgentHealthPayload Collect(int? pingMs)
    {
        _mac ??= SafeMac();
        return new AgentHealthPayload(
            _mac,
            CpuTempC: null,
            DiskFreePct: DiskFreePct(),
            RamUsedPct: RamUsedPct(),
            Mouse: HasDevice(RimTypeMouse),
            Keyboard: HasDevice(RimTypeKeyboard),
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

    /// <summary>Shu turdagi Raw Input qurilmasi bormi (null — aniqlab bo'lmadi)</summary>
    private static bool? HasDevice(uint type)
    {
        uint count = 0;
        var size = (uint)Marshal.SizeOf<RawInputDeviceList>();
        if (GetRawInputDeviceList(null, ref count, size) == uint.MaxValue) return null;
        if (count == 0) return false;
        var list = new RawInputDeviceList[count];
        var got = GetRawInputDeviceList(list, ref count, size);
        if (got == uint.MaxValue) return null;
        return list.Take((int)got).Any(d => d.dwType == type);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryStatusEx
    {
        public uint dwLength;
        public uint dwMemoryLoad;
        public ulong ullTotalPhys, ullAvailPhys, ullTotalPageFile, ullAvailPageFile, ullTotalVirtual, ullAvailVirtual, ullAvailExtendedVirtual;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct RawInputDeviceList
    {
        public IntPtr hDevice;
        public uint dwType;
    }

    [LibraryImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool GlobalMemoryStatusEx(ref MemoryStatusEx buffer);

    [LibraryImport("user32.dll", SetLastError = true)]
    private static partial uint GetRawInputDeviceList(
        [Out] RawInputDeviceList[]? list, ref uint count, uint size);
}
