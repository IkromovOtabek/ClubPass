using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using ClubPass.Core.Ipc;
using ClubPass.Core.State;

namespace ClubPass.Shell;

/// <summary>
/// Xizmat bilan named pipe aloqasi. Shell faqat ko'rsatadi: barcha qarorlar xizmatda. Aloqa bo'lmasa
/// ekran qulf qoladi (fail-closed). Pipe serveri haqiqatan ClubPass xizmati (session 0) ekani tekshiriladi —
/// aks holda boshqa dastur soxta "ochiq" holat yuborib, kompyuterni tekin ochishi mumkin edi.
/// </summary>
internal sealed partial class ServiceLink : IAsyncDisposable
{
    private readonly CancellationTokenSource _cts = new();
    private IpcChannel? _channel;

    public event Action<ShellView>? ViewReceived;
    public event Action<bool>? ConnectionChanged;
    public event Action<PinResultData>? PinResult;
    public event Action<EndResultData>? EndResult;
    public event Action<Core.Protocol.CatalogPayload>? CatalogReceived;
    public event Action<OrderResultData>? OrderResult;
    public event Action<ChatView>? ChatReceived;
    public event Action<CodeLoginResultData>? CodeLoginResult;
    public event Action<ChatResultData>? ChatResult;
    public event Action<ScreenshotRequestData>? ScreenshotRequested;
    public event Action<Core.Protocol.PcScreenStreamPayload>? ScreenStreamRequested;
    public event Action? ScreenStopRequested;
    public event Action<Core.Protocol.PcInputPayload>? InputRequested;

    public void Start() => _ = RunAsync(_cts.Token);

    public Task SendAsync(string type) => _channel?.SendAsync(type) ?? Task.CompletedTask;

    public Task SendAsync<T>(string type, T data) => _channel?.SendAsync(type, data) ?? Task.CompletedTask;

    private async Task RunAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            var pipe = new NamedPipeClientStream(".", ShellIpc.PipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
            try
            {
                await pipe.ConnectAsync(3000, ct);
                if (!IsTrustedServer(pipe)) throw new IOException("Pipe serveri ClubPass xizmati emas");
                var channel = new IpcChannel(pipe);
                _channel = channel;
                ConnectionChanged?.Invoke(true);
                while (await channel.ReceiveAsync(ct) is { } msg)
                {
                    switch (msg.Type)
                    {
                        case ServiceMessage.View when IpcChannel.Read<ShellView>(msg) is { } view:
                            ViewReceived?.Invoke(view);
                            break;
                        case ServiceMessage.PinResult when IpcChannel.Read<PinResultData>(msg) is { } pin:
                            PinResult?.Invoke(pin);
                            break;
                        case ServiceMessage.EndResult when IpcChannel.Read<EndResultData>(msg) is { } end:
                            EndResult?.Invoke(end);
                            break;
                        case ServiceMessage.Catalog when IpcChannel.Read<Core.Protocol.CatalogPayload>(msg) is { } catalog:
                            CatalogReceived?.Invoke(catalog);
                            break;
                        case ServiceMessage.OrderResult when IpcChannel.Read<OrderResultData>(msg) is { } order:
                            OrderResult?.Invoke(order);
                            break;
                        case ServiceMessage.Chat when IpcChannel.Read<ChatView>(msg) is { } chat:
                            ChatReceived?.Invoke(chat);
                            break;
                        case ServiceMessage.CodeLoginResult when IpcChannel.Read<CodeLoginResultData>(msg) is { } code:
                            CodeLoginResult?.Invoke(code);
                            break;
                        case ServiceMessage.ChatResult when IpcChannel.Read<ChatResultData>(msg) is { } sent:
                            ChatResult?.Invoke(sent);
                            break;
                        case ServiceMessage.Screenshot when IpcChannel.Read<ScreenshotRequestData>(msg) is { } shot:
                            ScreenshotRequested?.Invoke(shot);
                            break;
                        case ServiceMessage.ScreenStream when IpcChannel.Read<Core.Protocol.PcScreenStreamPayload>(msg) is { } stream:
                            ScreenStreamRequested?.Invoke(stream);
                            break;
                        case ServiceMessage.ScreenStop:
                            ScreenStopRequested?.Invoke();
                            break;
                        case ServiceMessage.Input when IpcChannel.Read<Core.Protocol.PcInputPayload>(msg) is { } input:
                            InputRequested?.Invoke(input);
                            break;
                    }
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
            catch (Exception)
            {
                // xizmat hali ishga tushmagan yoki qayta ishga tushmoqda
            }
            finally
            {
                if (_channel is { } c)
                {
                    _channel = null;
                    await c.DisposeAsync();
                }
                else
                {
                    await pipe.DisposeAsync();
                }
                ConnectionChanged?.Invoke(false);
            }
            try
            {
                await Task.Delay(1000, ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    private static bool IsTrustedServer(NamedPipeClientStream pipe)
    {
#if DEBUG
        // Debug: xizmatni konsolda (foydalanuvchi sessiyasida) ishga tushirib sinash mumkin
        if (Environment.GetEnvironmentVariable("CLUBPASS_DEV") == "1") return true;
#endif
        if (!GetNamedPipeServerProcessId(pipe.SafePipeHandle.DangerousGetHandle(), out var pid)) return false;
        try
        {
            using var p = Process.GetProcessById((int)pid);
            // Windows xizmatlari faqat session 0'da ishlaydi; foydalanuvchi dasturlari u yerda jarayon ocha olmaydi
            return p.SessionId == 0 && string.Equals(p.ProcessName, "ClubPass.Service", StringComparison.OrdinalIgnoreCase);
        }
        catch (ArgumentException)
        {
            return false;
        }
    }

    public async ValueTask DisposeAsync()
    {
        await _cts.CancelAsync();
        _cts.Dispose();
    }

    [LibraryImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool GetNamedPipeServerProcessId(IntPtr pipe, out uint serverProcessId);
}
