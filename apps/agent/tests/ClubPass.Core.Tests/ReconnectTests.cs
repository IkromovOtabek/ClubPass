using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using ClubPass.Core.Net;
using ClubPass.Core.State;
using ClubPass.Core.Time;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace ClubPass.Core.Tests;

/// <summary>Server javob bermay qolganda agent osilib qolmasdan qayta urinishi</summary>
public class ReconnectTests
{
    private static int FreePort()
    {
        var l = new TcpListener(IPAddress.Loopback, 0);
        l.Start();
        var port = ((IPEndPoint)l.LocalEndpoint).Port;
        l.Stop();
        return port;
    }

    private static AgentConnection Connection(int port) =>
        new($"http://127.0.0.1:{port}", "test-agent-key", new AgentCore("test-agent-key", new StopwatchClock()), NullLogger.Instance, "0.0.0")
        {
            ConnectTimeout = TimeSpan.FromSeconds(1),
            HeartbeatInterval = TimeSpan.FromMilliseconds(200),
            SilenceTimeout = TimeSpan.FromSeconds(1),
        };

    private static async Task StopAsync(CancellationTokenSource cts, Task run)
    {
        await cts.CancelAsync();
        await run.WaitAsync(TimeSpan.FromSeconds(15));
    }

    [Fact]
    public async Task Ulanishni_qabul_qilib_javob_bermagan_serverga_qayta_urinadi()
    {
        var port = FreePort();
        using var listener = new TcpListener(IPAddress.Loopback, port);
        listener.Start();
        using var cts = new CancellationTokenSource();
        var run = Connection(port).RunAsync(cts.Token);

        using var first = await listener.AcceptTcpClientAsync().WaitAsync(TimeSpan.FromSeconds(10));
        using var second = await listener.AcceptTcpClientAsync().WaitAsync(TimeSpan.FromSeconds(15));

        Assert.True(second.Connected);
        await StopAsync(cts, run);
    }

    [Theory]
    [InlineData(false)] // namespace ochildi, `agent.ready` kelmadi
    [InlineData(true)] // ishlab turgan aloqa jim o'ldi (heartbeat javobsiz)
    public async Task Jim_qolgan_aloqani_uzib_qayta_ulanadi(bool sendReady)
    {
        var port = FreePort();
        using var http = new HttpListener();
        http.Prefixes.Add($"http://127.0.0.1:{port}/");
        http.Start();
        using var cts = new CancellationTokenSource();
        var run = Connection(port).RunAsync(cts.Token);

        var first = ServeAsync(await http.GetContextAsync().WaitAsync(TimeSpan.FromSeconds(10)), sendReady);
        var again = await http.GetContextAsync().WaitAsync(TimeSpan.FromSeconds(15));

        Assert.True(again.Request.IsWebSocketRequest);
        var second = ServeAsync(again, sendReady);
        await StopAsync(cts, run);
        http.Abort();
        await Task.WhenAll(first, second).WaitAsync(TimeSpan.FromSeconds(10));
    }

    /// <summary>Eng sodda Socket.IO server: ulaydi, keyin hech qachon javob bermaydi</summary>
    private static async Task ServeAsync(HttpListenerContext context, bool sendReady)
    {
        try
        {
            var ws = (await context.AcceptWebSocketAsync(null)).WebSocket;
            Task Send(string text) => ws.SendAsync(Encoding.UTF8.GetBytes(text), WebSocketMessageType.Text, true, default);
            await Send("""0{"sid":"a","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}""");
            var buffer = new byte[65536];
            while (ws.State == WebSocketState.Open)
            {
                var r = await ws.ReceiveAsync(buffer, default);
                if (!Encoding.UTF8.GetString(buffer, 0, r.Count).StartsWith("40", StringComparison.Ordinal)) continue;
                await Send("""40/agent,{"sid":"b"}""");
                if (sendReady)
                    await Send("""42/agent,["agent.ready",{"pcId":"p","number":1,"clubName":"K","zoneName":"Z","status":"IDLE","config":{"adminPin":null}}]""");
            }
        }
        catch (Exception)
        {
            // mijoz ulanishni tashladi
        }
    }
}
