using System.IO.Pipes;
using System.Text.Json;
using ClubPass.Core.Ipc;
using ClubPass.Core.Protocol;
using ClubPass.Core.State;

namespace ClubPass.Core.Tests;

public class CodeLoginTests
{
    [Theory]
    [InlineData("123456", "123456")]
    [InlineData(" 12-34 56 ", "123456")]
    [InlineData("1234567", "123456")]
    [InlineData("12a3", "123")]
    [InlineData("١٢٣٤٥٦", "")] // ASCII bo'lmagan raqamlar qabul qilinmaydi (server regex: \d — faqat 0-9 kutiladi)
    [InlineData(null, "")]
    public void kiritilgan_matndan_faqat_6_ta_raqam(string? input, string expected) =>
        Assert.Equal(expected, CodeLogin.Normalize(input));

    [Theory]
    [InlineData("000123", true)]
    [InlineData("12345", false)]
    [InlineData("1234567", false)]
    [InlineData("12345a", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void faqat_6_xonali_kod_yaroqli(string? code, bool valid) => Assert.Equal(valid, CodeLogin.IsValid(code));

    [Fact]
    public void ack_natijasi_ekran_xabariga_aylanadi()
    {
        Assert.Equal(CodeLoginOutcome.Ok, CodeLogin.Classify(new CodeLoginAck(true, null, null)));
        Assert.Equal(CodeLoginOutcome.TooManyAttempts, CodeLogin.Classify(new CodeLoginAck(false, "Juda ko'p urinish", 429)));
        Assert.Equal(CodeLoginOutcome.WrongCode, CodeLogin.Classify(new CodeLoginAck(false, "Kod noto'g'ri yoki muddati o'tgan", 404)));
        Assert.Equal(CodeLoginOutcome.Rejected, CodeLogin.Classify(new CodeLoginAck(false, "Kompyuter band", 409)));
        Assert.Equal(CodeLoginOutcome.Rejected, CodeLogin.Classify(new CodeLoginAck(false, "Kod 6 ta raqam", null)));
        Assert.Equal(CodeLoginOutcome.Offline, CodeLogin.Classify(new CodeLoginAck(false, null, null)));
        Assert.Equal(CodeLoginOutcome.Offline, CodeLogin.Classify(null));
    }

    [Fact]
    public void server_ack_json_oqiladi_va_payload_code_bilan_yuboriladi()
    {
        var ack = JsonSerializer.Deserialize<CodeLoginAck>("""{"ok":false,"status":429,"error":"Juda ko'p urinish"}""", ProtocolJson.Options)!;
        Assert.Equal(CodeLoginOutcome.TooManyAttempts, CodeLogin.Classify(ack));
        Assert.Equal("""{"code":"123456"}""", JsonSerializer.Serialize(new CodeLoginPayload("123456"), ProtocolJson.Options));
    }
}

public class NewsCatalogTests
{
    [Fact]
    public void katalogda_news_bolmasa_null_bolsa_ham_oqiladi()
    {
        var none = JsonSerializer.Deserialize<CatalogAck>("""{"ok":true,"catalog":{"games":[],"menu":[]}}""", ProtocolJson.Options)!;
        Assert.Null(none.Catalog!.News);
        var nul = JsonSerializer.Deserialize<CatalogAck>("""{"ok":true,"catalog":{"games":[],"menu":[],"news":null}}""", ProtocolJson.Options)!;
        Assert.Null(nul.Catalog!.News);
        Assert.Null(CatalogPayload.Empty.News);
    }

    [Fact]
    public void yangiliklar_oqiladi()
    {
        const string json = """
            {"ok":true,"catalog":{"games":[],"menu":[],"news":[
              {"id":"n1","title":"Turnir","body":"Shanba kuni CS2 turniri","imageUrl":"https://cdn.example/t.png"},
              {"id":"n2","title":"Aksiya","body":"Tunda 20% chegirma","imageUrl":null}
            ]}}
            """;
        var news = JsonSerializer.Deserialize<CatalogAck>(json, ProtocolJson.Options)!.Catalog!.News!;
        Assert.Equal(2, news.Count);
        Assert.Equal("Turnir", news[0].Title);
        Assert.Equal("https://cdn.example/t.png", news[0].ImageUrl);
        Assert.Null(news[1].ImageUrl);
    }
}

public class ChatTests
{
    private readonly AgentCore _core = new(FakeServer.AgentKey, new FakeMonotonic());
    private readonly FakeServer _server = new();
    private readonly List<ChatView> _changes = [];

    public ChatTests()
    {
        _core.ChatChanged += _changes.Add;
        _core.OnReady(FakeServer.Ready());
        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(5)));
    }

    private static ChatMessageView Msg(string id, string sender = ChatSender.Staff, int minute = 0, bool isCall = false) =>
        new(id, sender, "matn " + id, isCall, new DateTimeOffset(2026, 12, 1, 10, minute, 0, TimeSpan.Zero));

    [Fact]
    public void tab_yopiq_bolsa_xodim_javobi_oqilmagan_ochilganda_nol()
    {
        _core.OnChatMessage(Msg("a"));
        _core.OnChatMessage(Msg("b", minute: 1));
        Assert.Equal(2, _core.Chat.Unread);
        Assert.Equal(["a", "b"], _core.Chat.Messages.Select(m => m.Id));

        _core.SetChatOpen(true);
        Assert.Equal(0, _core.Chat.Unread);
        _core.OnChatMessage(Msg("c", minute: 2));
        Assert.Equal(0, _core.Chat.Unread); // tab ochiq — darhol o'qildi

        _core.SetChatOpen(false);
        _core.OnChatMessage(Msg("d", minute: 3));
        Assert.Equal(1, _core.Chat.Unread);
    }

    [Fact]
    public void takror_kelgan_xabar_va_mijozning_oz_xabari_hisoblanmaydi()
    {
        _core.OnChatMessage(Msg("a"));
        _core.OnChatMessage(Msg("a"));
        _core.OnChatMessage(Msg("b", ChatSender.Customer, 1));
        Assert.Equal(2, _core.Chat.Messages.Count);
        Assert.Equal(1, _core.Chat.Unread);
    }

    [Fact]
    public void tarix_royxatni_almashtiradi_tartiblaydi_va_cheklaydi()
    {
        _core.OnChatMessage(Msg("x"));
        var history = Enumerable.Range(0, ChatView.MaxMessages + 10)
            .Select(i => Msg("h" + i, i % 2 == 0 ? ChatSender.Customer : ChatSender.Staff, i))
            .Reverse()
            .ToList();
        _core.OnChatHistory(history);
        var chat = _core.Chat;
        Assert.Equal(0, chat.Unread);
        Assert.Equal(ChatView.MaxMessages, chat.Messages.Count);
        Assert.Equal("h10", chat.Messages[0].Id); // eng eskilari tashlandi
        Assert.Equal("h" + (ChatView.MaxMessages + 9), chat.Messages[^1].Id);
    }

    [Fact]
    public void sessiya_tugasa_yoki_yangisi_boshlansa_suhbat_tozalanadi()
    {
        _core.OnChatMessage(Msg("a"));
        _core.OnSessionStart(_server.Start(TimeSpan.FromMinutes(5))); // o'sha sessiya qayta (qayta ulanish) — saqlanadi
        Assert.Single(_core.Chat.Messages);

        _core.OnSessionEnd(new SessionEndPayload(FakeServer.SessionId, EndReason.UserRequest));
        Assert.Same(ChatView.Empty, _core.Chat);
    }

    [Fact]
    public void suhbat_ozgarganda_hodisa_ozgarmasa_yoq()
    {
        _changes.Clear();
        _core.SetChatOpen(false);
        _core.Tick();
        Assert.Empty(_changes);
        _core.OnChatMessage(Msg("a"));
        Assert.Single(_changes);
        Assert.Equal(1, _changes[0].Unread);
    }

    [Fact]
    public void server_xabari_va_ack_json_oqiladi_send_payload_null_yubormaydi()
    {
        var m = JsonSerializer.Deserialize<ChatMessageView>(
            """{"id":"6f9c2c1e-0000-4000-8000-000000000001","sender":"STAFF","body":"Hozir boraman","isCall":false,"createdAt":"2026-12-01T10:05:00.000Z"}""",
            ProtocolJson.Options)!;
        Assert.Equal(ChatSender.Staff, m.Sender);
        Assert.Equal(new DateTimeOffset(2026, 12, 1, 10, 5, 0, TimeSpan.Zero), m.CreatedAt);

        var ack = JsonSerializer.Deserialize<ChatAck>("""{"ok":false,"status":429,"error":"Juda ko'p xabar"}""", ProtocolJson.Options)!;
        Assert.False(ack.Ok);
        Assert.Equal(429, ack.Status);

        Assert.Equal("""{"isCall":true}""", JsonSerializer.Serialize(new ChatSendPayload(null, true), ProtocolJson.Options));
        Assert.Equal("""{"body":"salom","isCall":false}""", JsonSerializer.Serialize(new ChatSendPayload("salom", false), ProtocolJson.Options));
    }

    [Fact]
    public async Task ipc_orqali_suhbat_va_kod_natijasi_otadi()
    {
        var name = "clubpass-test-" + Guid.NewGuid().ToString("N")[..8];
        await using var server = new NamedPipeServerStream(name, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);
        await using var client = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous);
        await Task.WhenAll(server.WaitForConnectionAsync(), client.ConnectAsync());
        await using var a = new IpcChannel(server);
        await using var b = new IpcChannel(client);
        _core.OnChatMessage(Msg("a"));
        await a.SendAsync(ServiceMessage.Chat, _core.Chat);
        await a.SendAsync(ServiceMessage.CodeLoginResult, new CodeLoginResultData(CodeLoginOutcome.TooManyAttempts, null));

        var chat = IpcChannel.Read<ChatView>((await b.ReceiveAsync())!);
        Assert.Equal(1, chat!.Unread);
        Assert.Equal("a", chat.Messages[0].Id);
        var code = IpcChannel.Read<CodeLoginResultData>((await b.ReceiveAsync())!);
        Assert.Equal(CodeLoginOutcome.TooManyAttempts, code!.Outcome);
    }
}
