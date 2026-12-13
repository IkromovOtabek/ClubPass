using System.Collections.Concurrent;
using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using ClubPass.Core.Ipc;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Service;

/// <summary>
/// Shell uchun named pipe server. Ulangan har bir Shell'ga joriy ko'rinish yuboriladi; Shell'dan
/// kelgan buyruqlar <see cref="CommandReceived"/> orqali xizmatga uzatiladi.
/// </summary>
internal sealed class ShellPipeServer(ILogger<ShellPipeServer> log)
{
    private readonly ConcurrentDictionary<IpcChannel, byte> _clients = new();
    private ShellView _current = new();
    private CatalogPayload _catalog = CatalogPayload.Empty;
    private ChatView _chat = ChatView.Empty;

    /// <summary>(kanal, xabar) — javob kerak bo'lsa shu kanalga yuboriladi</summary>
    public event Func<IpcChannel, IpcEnvelope, Task>? CommandReceived;

    public async Task RunAsync(CancellationToken ct)
    {
        var first = true;
        while (!ct.IsCancellationRequested)
        {
            NamedPipeServerStream pipe;
            try
            {
                pipe = NamedPipeServerStreamAcl.Create(
                    ShellIpc.PipeName,
                    PipeDirection.InOut,
                    maxNumberOfServerInstances: 4,
                    PipeTransmissionMode.Byte,
                    // Birinchi nusxa: nom boshqa jarayon tomonidan oldindan egallanmaganini kafolatlaydi
                    PipeOptions.Asynchronous | (first ? PipeOptions.FirstPipeInstance : PipeOptions.None),
                    inBufferSize: 0,
                    outBufferSize: 0,
                    Security());
                first = false;
            }
            catch (Exception e)
            {
                log.LogError("Pipe ochilmadi: {Message}", e.Message);
                await Task.Delay(TimeSpan.FromSeconds(2), ct);
                continue;
            }

            try
            {
                await pipe.WaitForConnectionAsync(ct);
            }
            catch (OperationCanceledException)
            {
                await pipe.DisposeAsync();
                break;
            }
            _ = ServeAsync(new IpcChannel(pipe), ct);
        }
    }

    public void Publish(ShellView view)
    {
        _current = view;
        foreach (var client in _clients.Keys) _ = SafeSend(client, ServiceMessage.View, view);
    }

    public void PublishCatalog(CatalogPayload catalog)
    {
        _catalog = catalog;
        foreach (var client in _clients.Keys) _ = SafeSend(client, ServiceMessage.Catalog, catalog);
    }

    /// <summary>Ekran rasmini ulangan Shell'dan so'raydi; Shell yo'q bo'lsa false</summary>
    public bool RequestScreenshot(string requestId)
    {
        var client = _clients.Keys.FirstOrDefault();
        if (client is null) return false;
        _ = SafeSend(client, ServiceMessage.Screenshot, new ScreenshotRequestData(requestId));
        return true;
    }

    /// <summary>Ulangan Shell'ga yuborish (ekran oqimi, kiritish); Shell yo'q bo'lsa false</summary>
    public bool SendToShell<T>(string type, T data)
    {
        var client = _clients.Keys.FirstOrDefault();
        if (client is null) return false;
        _ = SafeSend(client, type, data);
        return true;
    }

    public void PublishChat(ChatView chat)
    {
        _chat = chat;
        foreach (var client in _clients.Keys) _ = SafeSend(client, ServiceMessage.Chat, chat);
    }

    private async Task ServeAsync(IpcChannel channel, CancellationToken ct)
    {
        _clients[channel] = 0;
        try
        {
            await channel.SendAsync(ServiceMessage.View, _current, ct);
            await channel.SendAsync(ServiceMessage.Catalog, _catalog, ct);
            await channel.SendAsync(ServiceMessage.Chat, _chat, ct);
            while (await channel.ReceiveAsync(ct) is { } msg)
            {
                if (CommandReceived is { } handler) await handler(channel, msg);
            }
        }
        catch (Exception e) when (e is IOException or OperationCanceledException or InvalidDataException or System.Text.Json.JsonException)
        {
            // Shell uzildi yoki noto'g'ri xabar yubordi
        }
        finally
        {
            _clients.TryRemove(channel, out _);
            await channel.DisposeAsync();
        }
    }

    private static async Task SafeSend<T>(IpcChannel channel, string type, T data)
    {
        try
        {
            await channel.SendAsync(type, data);
        }
        catch (IOException)
        {
            // ServeAsync o'zi tozalaydi
        }
        catch (ObjectDisposedException)
        {
        }
    }

    private static PipeSecurity Security()
    {
        var s = new PipeSecurity();
        s.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
        s.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
        // Shell oddiy (admin bo'lmagan) foydalanuvchi nomidan ishlaydi
        s.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.AuthenticatedUserSid, null), PipeAccessRights.ReadWrite, AccessControlType.Allow));
        return s;
    }
}
