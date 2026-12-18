using System.Security;
using ClubPass.Core.Protocol;

namespace ClubPass.Core.Games;

public static class GameFileBrowser
{
    private const int MaxEach = 250;
    private static readonly string[] Extensions = [".exe", ".bat", ".cmd"];

    public static PcFileListPayload Browse(string requestId, string? requestedPath)
    {
        IReadOnlyList<PcFileEntry> roots;
        try
        {
            roots = DriveInfo.GetDrives()
                .Where(d => d.IsReady && (d.DriveType == DriveType.Fixed || d.DriveType == DriveType.Removable))
                .Select(d =>
                {
                    var root = d.RootDirectory.FullName;
                    var name = d.Name.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                    return new PcFileEntry(name.Length > 0 ? name : root, root, "dir");
                })
                .OrderBy(r => r.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }
        catch (Exception ex) when (IsFsError(ex))
        {
            return new PcFileListPayload(requestId, null, null, [], [], ex.Message);
        }

        var raw = requestedPath?.Trim();
        if (string.IsNullOrEmpty(raw))
            return new PcFileListPayload(requestId, null, null, roots, []);

        if (!Path.IsPathFullyQualified(raw))
            return new PcFileListPayload(requestId, raw, null, roots, [], "To'liq yo'l kerak");

        string full;
        try
        {
            full = Path.TrimEndingDirectorySeparator(Path.GetFullPath(raw));
        }
        catch (Exception ex) when (IsFsError(ex) || ex is ArgumentException || ex is NotSupportedException)
        {
            return new PcFileListPayload(requestId, raw, null, roots, [], "Yo'l noto'g'ri");
        }

        var rootPath = Path.GetPathRoot(full);
        if (rootPath is null || !roots.Any(r => PathEquals(r.Path, rootPath)))
            return new PcFileListPayload(requestId, full, null, roots, [], "Faqat mahalliy disklar");

        if (!Directory.Exists(full))
            return new PcFileListPayload(requestId, full, null, roots, [], "Papka topilmadi");

        try
        {
            var dirs = new List<PcFileEntry>();
            foreach (var dir in Directory.EnumerateDirectories(full))
            {
                if (dirs.Count >= MaxEach) break;
                try
                {
                    var info = new DirectoryInfo(dir);
                    if ((info.Attributes & (FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint)) != 0)
                        continue;
                    dirs.Add(new PcFileEntry(info.Name, info.FullName, "dir"));
                }
                catch (Exception ex) when (IsFsError(ex))
                {
                }
            }

            var files = new List<PcFileEntry>();
            foreach (var ext in Extensions)
            {
                if (files.Count >= MaxEach) break;
                foreach (var file in Directory.EnumerateFiles(full, "*" + ext, SearchOption.TopDirectoryOnly))
                {
                    if (files.Count >= MaxEach) break;
                    try
                    {
                        var info = new FileInfo(file);
                        if ((info.Attributes & (FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint)) != 0)
                            continue;
                        long? size = info.Length;
                        files.Add(new PcFileEntry(info.Name, info.FullName, "file", size));
                    }
                    catch (Exception ex) when (IsFsError(ex))
                    {
                    }
                }
            }

            dirs.Sort((a, b) => string.Compare(a.Name, b.Name, StringComparison.OrdinalIgnoreCase));
            files.Sort((a, b) => string.Compare(a.Name, b.Name, StringComparison.OrdinalIgnoreCase));
            var entries = dirs.Concat(files).ToList();
            var parent = Directory.GetParent(full)?.FullName;
            return new PcFileListPayload(requestId, full, parent, roots, entries);
        }
        catch (Exception ex) when (IsFsError(ex))
        {
            return new PcFileListPayload(requestId, full, null, roots, [], ex is UnauthorizedAccessException ? "Papkaga ruxsat yo'q" : ex.Message);
        }
    }

    private static bool PathEquals(string a, string b) =>
        string.Equals(Path.TrimEndingDirectorySeparator(a), Path.TrimEndingDirectorySeparator(b),
            OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal);

    private static bool IsFsError(Exception ex) =>
        ex is UnauthorizedAccessException or SecurityException or IOException;
}
