import { Bot } from 'grammy';
import type { Update } from 'grammy/types';
import { registerBotHandlers, type BotDeps } from './bot.service';

interface ApiCall {
  method: string;
  payload: Record<string, unknown>;
}

/** Tarmoqsiz bot: barcha API chaqiruvlari yoziladi va soxta javob qaytaradi. */
function makeBot(overrides: Partial<BotDeps> = {}) {
  const calls: ApiCall[] = [];
  const bot = new Bot('123:test', {
    botInfo: {
      id: 123,
      is_bot: true,
      first_name: 'ClubPass',
      username: 'clubpass_test_bot',
      can_join_groups: false,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
      can_connect_to_business: false,
      has_main_web_app: false,
    } as never,
  });
  bot.api.config.use((_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    return Promise.resolve({ ok: true, result: true } as never);
  });
  const users = {
    upsertFromTelegram: vi.fn().mockResolvedValue({}),
    setPhone: vi.fn().mockResolvedValue('saved' as const),
  };
  registerBotHandlers(bot, {
    users: users as unknown as BotDeps['users'],
    miniAppLink: 'https://t.me/clubpass_test_bot/app',
    ...overrides,
  });
  return { bot, calls, users };
}

const from = { id: 42, is_bot: false, first_name: 'Ali' };
let updateId = 1;
const message = (extra: Record<string, unknown>): Update =>
  ({
    update_id: updateId++,
    message: { message_id: updateId, date: 0, chat: { id: 42, type: 'private' }, from, ...extra },
  }) as unknown as Update;

describe('Telegram bot', () => {
  it('/start — salom va Mini App tugmasi (web_app)', async () => {
    const { bot, calls, users } = makeBot({ miniAppUrl: 'https://example.test/app' });
    await bot.handleUpdate(
      message({ text: '/start', entities: [{ type: 'bot_command', offset: 0, length: 6 }] }),
    );
    expect(users.upsertFromTelegram).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('sendMessage');
    expect(calls[0]!.payload.text).toContain('Ali');
    expect(JSON.stringify(calls[0]!.payload.reply_markup)).toContain(
      '"web_app":{"url":"https://example.test/app"}',
    );
  });

  it("MINIAPP_URL bo'lmasa — t.me havolasi", async () => {
    const { bot, calls } = makeBot();
    await bot.handleUpdate(
      message({ text: '/start', entities: [{ type: 'bot_command', offset: 0, length: 6 }] }),
    );
    expect(JSON.stringify(calls[0]!.payload.reply_markup)).toContain(
      'https://t.me/clubpass_test_bot/app',
    );
  });

  it("o'z kontakti saqlanadi, begona kontakt rad etiladi", async () => {
    const { bot, calls, users } = makeBot();
    await bot.handleUpdate(
      message({ contact: { user_id: 42, phone_number: '998 90 123-45-67', first_name: 'Ali' } }),
    );
    expect(users.setPhone).toHaveBeenCalledWith(42n, '+998901234567');
    expect(calls.at(-1)!.payload.text).toContain('saqlandi');

    await bot.handleUpdate(
      message({ contact: { user_id: 7, phone_number: '+998901112233', first_name: 'Boshqa' } }),
    );
    expect(users.setPhone).toHaveBeenCalledTimes(1);
    expect(calls.at(-1)!.payload.text).toContain('faqat');
  });

  it("raqam band bo'lsa — tegishli xabar", async () => {
    const { bot, calls, users } = makeBot();
    users.setPhone.mockResolvedValueOnce('taken');
    await bot.handleUpdate(message({ contact: { user_id: 42, phone_number: '+998901234567' } }));
    expect(calls.at(-1)!.payload.text).toContain('boshqa akkauntga');
  });

  const LOGIN_ID = 'a'.repeat(32);
  const startLogin = (id = LOGIN_ID) =>
    message({
      text: '/start login_' + id,
      entities: [{ type: 'bot_command', offset: 0, length: 6 }],
    });
  const callback = (data: string): Update =>
    ({
      update_id: updateId++,
      callback_query: {
        id: 'cb' + updateId,
        from,
        chat_instance: '1',
        data,
        message: { message_id: 5, date: 0, chat: { id: 42, type: 'private' }, text: 'x' },
      },
    }) as unknown as Update;

  function loginBot(describeResult: unknown = { code: '0427', device: 'iPhone', intent: 'login' }) {
    const logins = {
      describe: vi.fn().mockResolvedValue(describeResult),
      approve: vi.fn().mockResolvedValue('approved' as const),
      reject: vi.fn().mockResolvedValue(true),
    };
    return { logins, ...makeBot({ logins: logins as unknown as BotDeps['logins'] }) };
  }

  it('/start login_<id> — kod va qurilma, Tasdiqlash/Rad etish tugmalari; foydalanuvchi yaratilmaydi', async () => {
    const { bot, calls, users, logins } = loginBot();
    await bot.handleUpdate(startLogin());
    expect(logins.describe).toHaveBeenCalledWith(LOGIN_ID);
    expect(users.upsertFromTelegram).not.toHaveBeenCalled();
    const sent = calls.at(-1)!;
    expect(sent.payload.text).toContain('0427');
    expect(sent.payload.text).toContain('iPhone');
    const markup = JSON.stringify(sent.payload.reply_markup);
    expect(markup).toContain('tgl:ok:' + LOGIN_ID);
    expect(markup).toContain('tgl:no:' + LOGIN_ID);
  });

  it("eskirgan so'rov — xabar, tugmasiz", async () => {
    const { bot, calls } = loginBot(null);
    await bot.handleUpdate(startLogin());
    expect(calls.at(-1)!.payload.text).toContain('eskirgan');
    expect(calls.at(-1)!.payload.reply_markup).toBeUndefined();
  });

  it('Tasdiqlash — approve, xabar tugmasiz tahrirlanadi; Rad etish — reject', async () => {
    const { bot, calls, logins } = loginBot();
    await bot.handleUpdate(callback('tgl:ok:' + LOGIN_ID));
    expect(logins.approve).toHaveBeenCalledWith(LOGIN_ID, expect.objectContaining({ id: 42 }));
    expect(calls.map((c) => c.method)).toEqual(['answerCallbackQuery', 'editMessageText']);
    expect(calls.at(-1)!.payload.text).toContain('Tasdiqlandi');

    logins.approve.mockResolvedValueOnce('conflict');
    await bot.handleUpdate(callback('tgl:ok:' + LOGIN_ID));
    expect(calls.at(-1)!.payload.text).toContain('boshqa ClubPass hisobiga');

    await bot.handleUpdate(callback('tgl:no:' + LOGIN_ID));
    expect(logins.reject).toHaveBeenCalledWith(LOGIN_ID);
    expect(calls.at(-1)!.payload.text).toContain('rad etildi');

    // Noto'g'ri format — e'tiborsiz
    const before = calls.length;
    await bot.handleUpdate(callback('tgl:ok:zzz'));
    expect(logins.approve).toHaveBeenCalledTimes(2);
    expect(calls.length).toBe(before);
  });
});
