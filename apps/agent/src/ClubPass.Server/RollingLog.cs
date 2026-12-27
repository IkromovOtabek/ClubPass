using System.Text;

namespace ClubPass.Server;

/// <summary>Jarayon logi: 10 MB dan oshsa `.1` ga ko'chadi (disk to'lib qolmasin)</summary>
internal sealed class RollingLog : IAsyncDisposable
{
    private const long MaxBytes = 10 * 1024 * 1024;
    private readonly object _gate = new();
    private readonly string _path;
    private StreamWriter? _writer;

    public RollingLog(string path)
    {
        _path = path;
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        _writer = Open();
    }

    private StreamWriter Open() =>
        new(new FileStream(_path, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete), new UTF8Encoding(false)) { AutoFlush = true };

    public void Write(string? line)
    {
        if (line is null) return;
        lock (_gate)
        {
            if (_writer is null) return;
            try
            {
                if (_writer.BaseStream.Length > MaxBytes)
                {
                    _writer.Dispose();
                    File.Move(_path, _path + ".1", overwrite: true);
                    _writer = Open();
                }
                _writer.WriteLine($"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {line}");
            }
            catch (IOException)
            {
                // log yozilmasa ham server ishlayversin
            }
        }
    }

    public ValueTask DisposeAsync()
    {
        lock (_gate)
        {
            _writer?.Dispose();
            _writer = null;
        }
        return ValueTask.CompletedTask;
    }
}
