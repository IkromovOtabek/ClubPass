using System.Runtime.InteropServices;

namespace ClubPass.Service;

/// <summary>Foydalanuvchi sessiyasida jarayon ochish uchun Win32 API (xizmat session 0'da ishlaydi).</summary>
internal static class Native
{
    public const uint NoSession = 0xFFFFFFFF;
    public const uint CreateUnicodeEnvironment = 0x00000400;
    public const uint CreateNewProcessGroup = 0x00000200;
    private const uint MaximumAllowed = 0x02000000;
    private const int SecurityImpersonation = 2;
    private const int TokenPrimary = 1;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct StartupInfo
    {
        public int cb;
        public string? lpReserved;
        public string? lpDesktop;
        public string? lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct ProcessInformation
    {
        public IntPtr hProcess, hThread;
        public int dwProcessId, dwThreadId;
    }

#pragma warning disable SYSLIB1054 // CreateProcessAsUser struct'lari bilan klassik DllImport soddaroq
    [DllImport("kernel32.dll")]
    public static extern uint WTSGetActiveConsoleSessionId();

    [DllImport("wtsapi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool WTSQueryUserToken(uint sessionId, out IntPtr token);

    [DllImport("advapi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DuplicateTokenEx(
        IntPtr existing, uint access, IntPtr attributes, int impersonationLevel, int tokenType, out IntPtr newToken);

    [DllImport("userenv.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CreateEnvironmentBlock(out IntPtr environment, IntPtr token, [MarshalAs(UnmanagedType.Bool)] bool inherit);

    [DllImport("userenv.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DestroyEnvironmentBlock(IntPtr environment);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CreateProcessAsUser(
        IntPtr token, string? applicationName, string? commandLine, IntPtr processAttributes, IntPtr threadAttributes,
        [MarshalAs(UnmanagedType.Bool)] bool inheritHandles, uint creationFlags, IntPtr environment, string? currentDirectory,
        ref StartupInfo startupInfo, out ProcessInformation processInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool CloseHandle(IntPtr handle);

    [DllImport("advapi32.dll")]
    private static extern int RegQueryInfoKeyW(
        Microsoft.Win32.SafeHandles.SafeRegistryHandle key, IntPtr className, IntPtr classLength, IntPtr reserved,
        IntPtr subKeys, IntPtr maxSubKeyLength, IntPtr maxClassLength, IntPtr values, IntPtr maxValueNameLength,
        IntPtr maxValueLength, IntPtr securityDescriptor, out long lastWriteTime);

    /// <summary>Registr bo'limi oxirgi yozilgan vaqt (UTC); o'qilmasa null</summary>
    public static DateTime? KeyLastWriteUtc(Microsoft.Win32.RegistryKey key)
    {
        var rc = RegQueryInfoKeyW(key.Handle, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero,
            IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, out var fileTime);
        return rc == 0 ? DateTime.FromFileTimeUtc(fileTime) : null;
    }

    [DllImport("advapi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetTokenInformation(IntPtr token, int infoClass, out int info, int length, out int returnLength);

    private const int TokenElevationType = 18;
    private const int TokenElevationTypeLimited = 3;
    private const int TokenElevationTypeFull = 2;

    /// <summary>
    /// Foydalanuvchi administratormi (UAC bilan cheklangan token ham hisobga olinadi). Admin akkauntida
    /// ish stoli almashtirilmaydi va siyosatlar qo'llanmaydi — klub xodimi kompyuterni boshqara olishi uchun.
    /// </summary>
    public static bool IsAdministrator(IntPtr token, System.Security.Principal.WindowsIdentity identity)
    {
        if (GetTokenInformation(token, TokenElevationType, out var type, sizeof(int), out _)
            && type is TokenElevationTypeLimited or TokenElevationTypeFull)
        {
            return true;
        }
        return new System.Security.Principal.WindowsPrincipal(identity)
            .IsInRole(System.Security.Principal.WindowsBuiltInRole.Administrator);
    }
#pragma warning restore SYSLIB1054

    /// <summary>Faol konsol sessiyasidagi foydalanuvchi tokeni (hech kim kirmagan bo'lsa null).</summary>
    public static IntPtr? ActiveUserToken(out uint sessionId)
    {
        sessionId = WTSGetActiveConsoleSessionId();
        if (sessionId == NoSession) return null;
        return WTSQueryUserToken(sessionId, out var token) ? token : null;
    }

    /// <summary>Jarayonni foydalanuvchi sessiyasida, uning nomidan ochadi. Natija — PID.</summary>
    public static int StartAsUser(IntPtr userToken, string exePath, string? arguments)
    {
        if (!DuplicateTokenEx(userToken, MaximumAllowed, IntPtr.Zero, SecurityImpersonation, TokenPrimary, out var primary))
            throw new System.ComponentModel.Win32Exception();
        var env = IntPtr.Zero;
        try
        {
            if (!CreateEnvironmentBlock(out env, primary, false)) env = IntPtr.Zero;
            var si = new StartupInfo { cb = Marshal.SizeOf<StartupInfo>(), lpDesktop = @"winsta0\default" };
            var cmd = "\"" + exePath + "\"" + (string.IsNullOrEmpty(arguments) ? "" : " " + arguments);
            if (!CreateProcessAsUser(
                    primary, exePath, cmd, IntPtr.Zero, IntPtr.Zero, false,
                    CreateUnicodeEnvironment | CreateNewProcessGroup, env,
                    Path.GetDirectoryName(exePath), ref si, out var pi))
            {
                throw new System.ComponentModel.Win32Exception();
            }
            CloseHandle(pi.hThread);
            CloseHandle(pi.hProcess);
            return pi.dwProcessId;
        }
        finally
        {
            if (env != IntPtr.Zero) DestroyEnvironmentBlock(env);
            CloseHandle(primary);
        }
    }
}
