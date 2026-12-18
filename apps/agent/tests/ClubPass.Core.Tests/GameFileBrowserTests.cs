using ClubPass.Core.Games;

namespace ClubPass.Core.Tests;

public class GameFileBrowserTests
{
    [Fact]
    public void ildizlar_royxati_qaytadi()
    {
        var res = GameFileBrowser.Browse("req-1", null);
        Assert.Equal("req-1", res.RequestId);
        Assert.Null(res.Error);
        Assert.NotEmpty(res.Roots);
        Assert.Empty(res.Entries);
    }

    [Fact]
    public void oyin_fayllari_va_papkalar_ajratiladi()
    {
        var root = Directory.CreateTempSubdirectory("clubpass-files-");
        try
        {
            Directory.CreateDirectory(Path.Combine(root.FullName, "CS"));
            File.WriteAllText(Path.Combine(root.FullName, "start.bat"), "echo 1");
            File.WriteAllText(Path.Combine(root.FullName, "game.EXE"), "");
            File.WriteAllText(Path.Combine(root.FullName, "run.cmd"), "");
            File.WriteAllText(Path.Combine(root.FullName, "readme.txt"), "");

            var res = GameFileBrowser.Browse("req-2", root.FullName);

            Assert.Null(res.Error);
            Assert.Equal(Path.TrimEndingDirectorySeparator(root.FullName), res.Path);
            Assert.Contains(res.Entries, e => e is { Name: "CS", Kind: "dir" });
            Assert.Contains(res.Entries, e => e is { Name: "start.bat", Kind: "file" });
            Assert.Contains(res.Entries, e => e is { Name: "game.EXE", Kind: "file" });
            Assert.Contains(res.Entries, e => e is { Name: "run.cmd", Kind: "file" });
            Assert.DoesNotContain(res.Entries, e => e.Name == "readme.txt");
            Assert.Equal(res.Roots.Count(r => r.Kind == "dir"), res.Roots.Count);
        }
        finally
        {
            root.Delete(true);
        }
    }

    [Fact]
    public void nisbiy_yo_l_rad_etiladi()
    {
        var res = GameFileBrowser.Browse("req-3", "game\\CS");
        Assert.Equal("To'liq yo'l kerak", res.Error);
        Assert.Empty(res.Entries);
    }

    [Fact]
    public void yo_q_papka_xato_qaytaradi()
    {
        var root = Path.Combine(Path.GetTempPath(), "clubpass-yoq-" + Guid.NewGuid().ToString("N"));
        var res = GameFileBrowser.Browse("req-4", root);
        Assert.Equal("Papka topilmadi", res.Error);
    }
}
