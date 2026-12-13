using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace ClubPass.Ulash;

/// <summary>
/// Kompyuterni klubga ulash: agentni (yonida bo'lmasa serverdan) oladi va install.ps1'ni
/// -Server/-EnrollToken bilan ishga tushiradi. Sozlama exe oxirida:
/// UTF-8 "server\ntoken" + 4 bayt uzunlik (LE) + "CPULASH1".
/// </summary>
internal static class Program
{
    private const string Magic = "CPULASH1";
    private const string ZipName = "ClubPassAgent-win-x64.zip";

    private static int Main()
    {
        Console.OutputEncoding = Encoding.UTF8;
        Console.Title = "ClubPass — kompyuterni ulash";
        Console.WriteLine("ClubPass — kompyuterni klubga ulash");
        Console.WriteLine();
        try
        {
            var (server, token) = ReadConfig();
            Console.WriteLine("Server: " + server);
            var dir = FindAgentDir() ?? DownloadAgent(server);
            var code = RunInstall(dir, server, token);
            Console.WriteLine();
            Console.WriteLine(code == 0
                ? "Tayyor. Kompyuter admin panelning «Yangi kompyuterlar» ro'yxatiga tushdi — tasdiqlang."
                : "O'rnatishda xato (kod " + code + "). Yuqoridagi yozuvni admin'ga yuboring.");
            Pause();
            return code;
        }
        catch (Exception e)
        {
            Console.WriteLine();
            Console.WriteLine("Xato: " + e.Message);
            Pause();
            return 1;
        }
    }

    private static (string Server, string Token) ReadConfig()
    {
        var path = Process.GetCurrentProcess().MainModule!.FileName;
        var bytes = File.ReadAllBytes(path);
        var tail = Encoding.ASCII.GetBytes(Magic);
        var n = bytes.Length;
        if (n < 12 || !bytes.Skip(n - 8).SequenceEqual(tail))
            throw new InvalidOperationException("Fayl buzilgan yoki to'g'ridan-to'g'ri serverdan olingan. Ulash faylini admin paneldan («Kompyuter qo'shish» → «Ulash faylini yaratish») qayta yuklab oling.");
        var len = BitConverter.ToInt32(bytes, n - 12);
        if (len <= 0 || len > 4096 || len > n - 12) throw new InvalidOperationException("Ulash fayli buzilgan — qayta yuklab oling.");
        var parts = Encoding.UTF8.GetString(bytes, n - 12 - len, len).Split('\n');
        var server = parts[0].Trim().TrimEnd('/');
        var token = parts.Length > 1 ? parts[1].Trim() : "";
        if (!Regex.IsMatch(server, @"^https?://[^\s""']+$") || !Regex.IsMatch(token, @"^cpe_[A-Za-z0-9_-]+$"))
            throw new InvalidOperationException("Ulash fayli buzilgan — qayta yuklab oling.");
        return (server, token);
    }

    /// <summary>Exe agent papkasida (install.ps1 yonida) yoki uning ichki papkasida turgan bo'lsa.</summary>
    private static string? FindAgentDir()
    {
        var here = AppDomain.CurrentDomain.BaseDirectory;
        if (File.Exists(Path.Combine(here, "install.ps1"))) return here;
        var sub = Path.Combine(here, "ClubPassAgent-win-x64");
        return File.Exists(Path.Combine(sub, "install.ps1")) ? sub : null;
    }

    private static string DownloadAgent(string server)
    {
        var work = Path.Combine(Path.GetTempPath(), "ClubPass-ulash");
        if (Directory.Exists(work)) Directory.Delete(work, true);
        Directory.CreateDirectory(work);
        var zip = Path.Combine(work, ZipName);
        Console.WriteLine("Agent yuklab olinmoqda...");
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        using (var web = new WebClient())
        {
            var last = -1;
            web.DownloadProgressChanged += (_, e) =>
            {
                if (e.ProgressPercentage / 10 == last) return;
                last = e.ProgressPercentage / 10;
                Console.Write("\r  " + e.ProgressPercentage + "%   ");
            };
            web.DownloadFileTaskAsync(new Uri(server + "/app/agent/download"), zip).GetAwaiter().GetResult();
        }
        Console.WriteLine("\r  100%   ");
        var outDir = Path.Combine(work, "agent");
        ZipFile.ExtractToDirectory(zip, outDir);
        var script = Directory.GetFiles(outDir, "install.ps1", SearchOption.AllDirectories).FirstOrDefault()
            ?? throw new InvalidOperationException("Arxivda install.ps1 yo'q");
        return Path.GetDirectoryName(script)!;
    }

    private static int RunInstall(string dir, string server, string token)
    {
        Console.WriteLine("O'rnatilmoqda: " + dir);
        // Yuklab olingan fayllardagi "Internetdan" belgisini olib tashlaymiz, keyin install.ps1
        var cmd = "Get-ChildItem -LiteralPath '" + dir.Replace("'", "''") + "' -Recurse | Unblock-File; " +
                  "& '" + Path.Combine(dir, "install.ps1").Replace("'", "''") + "' -Server '" + server + "' -EnrollToken '" + token + "'";
        var psi = new ProcessStartInfo("powershell.exe",
            "-NoProfile -ExecutionPolicy Bypass -Command \"" + cmd.Replace("\"", "\\\"") + "\"")
        {
            UseShellExecute = false,
            WorkingDirectory = dir,
        };
        using var p = Process.Start(psi)!;
        p.WaitForExit();
        return p.ExitCode;
    }

    private static void Pause()
    {
        Console.WriteLine();
        Console.WriteLine("Oynani yopish uchun istalgan tugmani bosing...");
        try { Console.ReadKey(true); } catch (InvalidOperationException) { }
    }
}
