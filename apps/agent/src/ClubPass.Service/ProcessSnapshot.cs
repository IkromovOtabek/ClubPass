using System.Runtime.InteropServices;
using ClubPass.Core.Processes;

namespace ClubPass.Service;

/// <summary>
/// Barcha jarayonlar bir zumda (Toolhelp32): PID, ota-ona PID, nom, sessiya va to'liq yo'l.
/// Yo'l QueryFullProcessImageName bilan (PROCESS_QUERY_LIMITED_INFORMATION — SYSTEM foydalanuvchi
/// jarayonlarini doim o'qiydi; himoyalangan tizim jarayonlarida null). `Process.GetProcesses`dan
/// tezroq va ota-onani beradi — o'yin launcheri ishga tushirgan jarayonni aniqlash uchun kerak.
/// </summary>
internal static partial class ProcessSnapshot
{
    private const uint Th32csSnapProcess = 0x00000002;
    private const uint ProcessQueryLimitedInformation = 0x1000;
    private const uint ProcessTerminate = 0x0001;
    private static readonly IntPtr InvalidHandle = new(-1);

    /// <param name="onlySession">Faqat shu sessiya jarayonlari uchun yo'l o'qiladi (qolganlari null)</param>
    public static List<ProcessFacts> Take(int onlySession)
    {
        var list = new List<ProcessFacts>(256);
        var snap = CreateToolhelp32Snapshot(Th32csSnapProcess, 0);
        if (snap == InvalidHandle) return list;
        try
        {
            var entry = new ProcessEntry32 { dwSize = (uint)Marshal.SizeOf<ProcessEntry32>() };
            if (!Process32FirstW(snap, ref entry)) return list;
            do
            {
                var pid = (int)entry.th32ProcessID;
                if (pid == 0) continue;
                var session = ProcessIdToSessionId(entry.th32ProcessID, out var s) ? (int)s : -1;
                var path = session == onlySession && onlySession > 0 ? ImagePath(entry.th32ProcessID) : null;
                list.Add(new ProcessFacts(pid, (int)entry.th32ParentProcessID, entry.szExeFile, path, session));
            }
            while (Process32NextW(snap, ref entry));
        }
        finally
        {
            CloseHandle(snap);
        }
        return list;
    }

    /// <summary>Bitta jarayonni yopadi (bolalari alohida baholanadi)</summary>
    public static bool Kill(int pid)
    {
        var h = OpenProcess(ProcessTerminate, false, (uint)pid);
        if (h == IntPtr.Zero) return false;
        try
        {
            return TerminateProcess(h, 1);
        }
        finally
        {
            CloseHandle(h);
        }
    }

    internal static string? ImagePath(uint pid)
    {
        var h = OpenProcess(ProcessQueryLimitedInformation, false, pid);
        if (h == IntPtr.Zero) return null;
        try
        {
            var buffer = new char[1024];
            var size = (uint)buffer.Length;
            return QueryFullProcessImageNameW(h, 0, buffer, ref size) ? new string(buffer, 0, (int)size) : null;
        }
        finally
        {
            CloseHandle(h);
        }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct ProcessEntry32
    {
        public uint dwSize;
        public uint cntUsage;
        public uint th32ProcessID;
        public IntPtr th32DefaultHeapID;
        public uint th32ModuleID;
        public uint cntThreads;
        public uint th32ParentProcessID;
        public int pcPriClassBase;
        public uint dwFlags;

        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
        public string szExeFile;
    }

#pragma warning disable SYSLIB1054 // ByValTStr struct bilan klassik DllImport soddaroq
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint processId);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool Process32FirstW(IntPtr snapshot, ref ProcessEntry32 entry);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool Process32NextW(IntPtr snapshot, ref ProcessEntry32 entry);
#pragma warning restore SYSLIB1054

    [LibraryImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool ProcessIdToSessionId(uint processId, out uint sessionId);

    [LibraryImport("kernel32.dll", SetLastError = true)]
    private static partial IntPtr OpenProcess(uint access, [MarshalAs(UnmanagedType.Bool)] bool inherit, uint processId);

    [LibraryImport("kernel32.dll", SetLastError = true, StringMarshalling = StringMarshalling.Utf16)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool QueryFullProcessImageNameW(IntPtr process, uint flags, [Out] char[] buffer, ref uint size);

    [LibraryImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool TerminateProcess(IntPtr process, uint exitCode);

    [LibraryImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool CloseHandle(IntPtr handle);
}
