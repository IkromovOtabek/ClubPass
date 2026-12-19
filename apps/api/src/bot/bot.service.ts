import {
  Injectable,
  Logger,
  Module,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Bot, GrammyError, InlineKeyboard, type Context } from 'grammy';
import { TELEGRAM_LOGIN_START_PREFIX } from '@clubpass/shared';
import { TelegramLoginService } from '../auth/customer/telegram-login.service';
import { normalizePhone } from '../auth/telegram-init-data';
import type { Env } from '../config/env';
import { UsersModule } from '../users/users.module';
import { UsersService } from '../users/users.service';
import { botText } from './bot.messages';

export interface BotDeps {
  users: Pick<UsersService, 'upsertFromTelegram' | 'setPhone'>;
  /** Mobil ilovaga kirish so'rovlari (`/start login_<id>`) */
  logins?: Pick<TelegramLoginService, 'describe' | 'approve' | 'reject'>;
  /** Mini App tugmasi: HTTPS manzil bo'lsa web_app, aks holda t.me havolasi */
  miniAppUrl?: string;
  miniAppLink: string;
  logger?: Pick<Logger, 'warn' | 'error'>;
}

const LOGIN_OK = 'tgl:ok:';
const LOGIN_NO = 'tgl:no:';

/** Bot buyruqlari. Alohida funksiya — testlarda tarmoqsiz `handleUpdate` bilan tekshiriladi. */
export function registerBotHandlers(bot: Bot, deps: BotDeps): void {
  const openKeyboard = () =>
    deps.miniAppUrl
      ? new InlineKeyboard().webApp(botText.openApp, deps.miniAppUrl)
      : new InlineKeyboard().url(botText.openApp, deps.miniAppLink);

  bot.command('start', async (ctx) => {
    const payload = typeof ctx.match === 'string' ? ctx.match.trim() : '';
    if (payload.startsWith(TELEGRAM_LOGIN_START_PREFIX) && deps.logins) {
      const loginId = payload.slice(TELEGRAM_LOGIN_START_PREFIX.length);
      const req = await deps.logins.describe(loginId);
      if (!req) {
        await ctx.reply(botText.loginExpired);
        return;
      }
      await ctx.reply(botText.loginRequest(req), {
        reply_markup: new InlineKeyboard()
          .text(botText.loginApprove, LOGIN_OK + loginId)
          .text(botText.loginReject, LOGIN_NO + loginId),
      });
      return;
    }
    if (ctx.from) await deps.users.upsertFromTelegram(ctx.from);
    await ctx.reply(botText.start(ctx.from?.first_name), { reply_markup: openKeyboard() });
  });

  bot.command('help', (ctx) => ctx.reply(botText.help));

  bot.callbackQuery(/^tgl:(ok|no):([a-f0-9]{32})$/, async (ctx) => {
    const [, action, loginId] = ctx.match;
    if (!deps.logins || !loginId) return;
    let text: string;
    if (action === 'no') {
      text = (await deps.logins.reject(loginId)) ? botText.loginRejected : botText.loginExpired;
    } else {
      const res = await deps.logins.approve(loginId, ctx.from);
      text =
        res === 'approved'
          ? botText.loginApproved
          : res === 'linked'
            ? botText.loginLinked
            : res === 'conflict'
              ? botText.loginConflict
              : botText.loginExpired;
    }
    await ctx.answerCallbackQuery();
    // Tugmalar olib tashlanadi — qayta bosib bo'lmaydi
    await ctx.editMessageText(text);
  });

  // Mini App'dagi requestContact() ham raqamni shu chatga yuboradi
  bot.on('message:contact', async (ctx: Context) => {
    const contact = ctx.message?.contact;
    if (!ctx.from || !contact) return;
    if (contact.user_id !== ctx.from.id) {
      await ctx.reply(botText.phoneNotOwn);
      return;
    }
    const phone = normalizePhone(contact.phone_number);
    if (!phone) {
      await ctx.reply(botText.phoneInvalid);
      return;
    }
    await deps.users.upsertFromTelegram(ctx.from);
    const res = await deps.users.setPhone(BigInt(ctx.from.id), phone);
    await ctx.reply(res === 'taken' ? botText.phoneTaken : botText.phoneSaved, {
      reply_markup: { remove_keyboard: true },
    });
  });

  bot.catch((err) => {
    deps.logger?.error(
      'Bot xatosi (update ' + err.ctx.update.update_id + '): ' + String(err.error),
    );
  });
}

/**
 * Telegram bot (grammY). TELEGRAM_BOT_MODE=off bo'lsa ishga tushmaydi va xabarlar faqat logga yoziladi.
 */
@Injectable()
export class BotService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BotService.name);
  private readonly bot?: Bot;
  private readonly miniAppUrl?: string;

  constructor(config: ConfigService<Env, true>, users: UsersService, logins: TelegramLoginService) {
    if (config.get('TELEGRAM_BOT_MODE', { infer: true }) === 'off') return;
    this.miniAppUrl = config.get('MINIAPP_URL', { infer: true });
    this.bot = new Bot(config.get('TELEGRAM_BOT_TOKEN', { infer: true }));
    registerBotHandlers(this.bot, {
      users,
      logins,
      miniAppUrl: this.miniAppUrl,
      miniAppLink:
        'https://t.me/' +
        config.get('TELEGRAM_BOT_USERNAME', { infer: true }) +
        '/' +
        config.get('TELEGRAM_MINIAPP_NAME', { infer: true }),
      logger: this.logger,
    });
  }

  get enabled(): boolean {
    return Boolean(this.bot);
  }

  onApplicationBootstrap(): void {
    const bot = this.bot;
    if (!bot) return;
    // Long polling fon rejimida; token noto'g'ri bo'lsa API ishlashda davom etadi
    bot
      .start({
        allowed_updates: ['message', 'callback_query'],
        onStart: (me) => {
          this.logger.log('Bot ishga tushdi: @' + me.username);
          void this.setupMenu(bot);
        },
      })
      .catch((err: unknown) => this.logger.error('Bot to‘xtadi: ' + String(err)));
  }

  async onModuleDestroy(): Promise<void> {
    if (this.bot?.isRunning()) await this.bot.stop();
  }

  /** Foydalanuvchiga xabar. Bot o'chiq yoki foydalanuvchi botni bloklagan bo'lsa — log. */
  async send(telegramId: bigint, text: string): Promise<void> {
    if (!this.bot) {
      this.logger.log('[bot o‘chiq] ' + telegramId + ': ' + text.replace(/\n/g, ' | '));
      return;
    }
    try {
      await this.bot.api.sendMessage(Number(telegramId), text);
    } catch (err) {
      const msg = err instanceof GrammyError ? err.description : String(err);
      this.logger.warn('Xabar yuborilmadi (' + telegramId + '): ' + msg);
    }
  }

  private async setupMenu(bot: Bot): Promise<void> {
    try {
      await bot.api.setMyCommands([
        { command: 'start', description: botText.openApp },
        { command: 'help', description: 'Yordam' },
      ]);
      if (this.miniAppUrl) {
        await bot.api.setChatMenuButton({
          menu_button: {
            type: 'web_app',
            text: botText.menuButton,
            web_app: { url: this.miniAppUrl },
          },
        });
      }
    } catch (err) {
      this.logger.warn('Bot menyusi sozlanmadi: ' + String(err));
    }
  }
}

@Module({ imports: [UsersModule], providers: [BotService], exports: [BotService] })
export class BotModule {}
