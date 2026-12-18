import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { Prisma } from '@prisma/client';
import { ASSET_BACKGROUND_PREFIX, suggestGameGroup } from '@clubpass/shared';
import { newGamesFrom } from './game-sync';
import { sniffImage, MAX_BACKGROUND_BYTES } from '../clubs/club-assets.controller';
import { MAX_GAME_ICON_UPLOAD_BYTES, normalizeCover } from './game-cover';
import { GameIconService } from './game-icon.service';
import {
  createGameSchema,
  gamesSyncSchema,
  createMenuCategorySchema,
  createMenuItemSchema,
  stockMoveSchema,
  stockMovementsQuerySchema,
  updateGameSchema,
  updateMenuCategorySchema,
  updateMenuItemSchema,
  type CreateGameInput,
  type GamesSyncInput,
  type CreateMenuCategoryInput,
  type CreateMenuItemInput,
  type StockMoveInput,
  type StockMovementsQuery,
  type UpdateGameInput,
  type UpdateMenuCategoryInput,
  type UpdateMenuItemInput,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, CurrentAdmin, MANAGERS } from '../auth/decorators';
import type { AdminPrincipal } from '../auth/auth.types';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogService } from './catalog.service';
import { InventoryService } from './inventory.service';
import { AuditAction } from '../audit/audit.interceptor';

/** Admin menyusi: mahsulot + combo tarkibi (nomlari bilan) */
const itemInclude = {
  components: { include: { item: { select: { id: true, name: true, stock: true } } } },
} as const;

/** `games/sync`: yangi o'yinlar muqovasini shuncha kutadi (qolgani fonda) */
const SYNC_COVER_WAIT_MS = 20_000;

/** Nom takrorlansa — 409 (unique [clubId, name]). */
async function uniqueName<T>(op: Promise<T>): Promise<T> {
  try {
    return await op;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ConflictException('Bu nom klubda allaqachon bor');
    }
    throw err;
  }
}

/** Admin qo'ygan rasm manbasi: tashqi havola yoki yuklangan fayl */
function iconSourceOf(iconUrl: string): 'URL' | 'UPLOAD' {
  return iconUrl.startsWith(ASSET_BACKGROUND_PREFIX) ? 'UPLOAD' : 'URL';
}

/**
 * O'yinlar katalogi (launcher). O'chirish o'rniga `isActive: false` — eski yozuvlar saqlanadi.
 * Har o'zgarishda klub agentlariga `catalog.updated`.
 */
@ApiTags('catalog')
@Controller('clubs/:clubId/games')
export class GamesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    private readonly icons: GameIconService,
  ) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.prisma.game.findMany({
      where: { clubId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  @Post()
  @AdminAuth(...MANAGERS)
  @ApiZodBody(createGameSchema)
  async create(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(createGameSchema)) body: CreateGameInput,
  ) {
    const game = await uniqueName(
      this.prisma.game.create({
        data: { ...body, clubId, iconSource: body.iconUrl ? iconSourceOf(body.iconUrl) : null },
      }),
    );
    this.catalog.changed(clubId);
    // Rasmsiz o'yin qolmasin: Steam → SteamGridDB → AI → neon muqova (fonda)
    if (!game.iconUrl) this.icons.fillMissingInBackground(clubId);
    return game;
  }

  /**
   * Rasmlar agenti (fonda; natija ro'yxatda ko'rinadi): rasmsizlarga muqova, avtomatik qo'yilgan
   * past sifatli rasmlarni (neon, AI, kichik, gorizontal) yaxshisiga almashtirish. Admin yuklagan
   * yoki havola bergan rasmga tegilmaydi. `checked` — tekshiriladigan o'yinlar soni.
   */
  @Post('icons/auto')
  @AdminAuth(...MANAGERS)
  async autoIcons(@Param('clubId', ParseUUIDPipe) clubId: string) {
    const [missing, checked] = await Promise.all([
      this.prisma.game.count({ where: { clubId, iconUrl: null } }),
      this.icons.countCheckable(clubId),
    ]);
    if (checked > 0) this.icons.improveInBackground(clubId);
    return { missing, checked };
  }

  /**
   * Katalogni kompyuter skaneri bilan moslash (admin tanlagan ro'yxat): kompyuterda topilmagan
   * o'yinlar o'chiriladi (yuklangan rasmi bilan), yangilari ko'rinadigan qilib qo'shiladi va
   * muqovasi shu so'rovning o'zida qo'yiladi (`SYNC_COVER_WAIT_MS` gacha, qolgani fonda davom etadi).
   */
  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...MANAGERS)
  @ApiZodBody(gamesSyncSchema)
  async sync(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(gamesSyncSchema)) body: GamesSyncInput,
  ) {
    const { added, updated, removed } = await this.prisma.$transaction(async (tx) => {
      const gone = await tx.game.findMany({
        where: { clubId, id: { in: body.removeIds } },
        select: { id: true, iconUrl: true },
      });
      const assetIds = gone.flatMap((g) =>
        g.iconUrl?.startsWith(ASSET_BACKGROUND_PREFIX)
          ? [g.iconUrl.slice(ASSET_BACKGROUND_PREFIX.length)]
          : [],
      );
      if (gone.length) await tx.game.deleteMany({ where: { id: { in: gone.map((g) => g.id) } } });
      if (assetIds.length) {
        await tx.clubAsset.deleteMany({
          where: { clubId, kind: 'GAME_ICON', id: { in: assetIds } },
        });
      }
      const existing = await tx.game.findMany({
        where: { clubId },
        select: { id: true, name: true, exePath: true, sortOrder: true },
      });
      const byId = new Map(existing.map((g) => [g.id, g]));
      const norm = (v: string) => v.trim().toLowerCase();
      let updated = 0;
      for (const u of body.updates ?? []) {
        const cur = byId.get(u.id);
        if (!cur || norm(cur.exePath) === norm(u.exePath)) continue;
        if (existing.some((g) => g.id !== u.id && norm(g.exePath) === norm(u.exePath))) continue;
        await tx.game.updateMany({ where: { id: u.id, clubId }, data: { exePath: u.exePath } });
        cur.exePath = u.exePath;
        updated++;
      }
      const fresh = newGamesFrom(body.add, existing);
      let order = existing.reduce((m, g) => Math.max(m, g.sortOrder), 0);
      const res = fresh.length
        ? await tx.game.createMany({
            data: fresh.map((g) => ({
              clubId,
              name: g.name,
              exePath: g.exePath,
              args: g.args || null,
              groupName: g.groupName ?? suggestGameGroup(g.exePath),
              sortOrder: ++order,
            })),
            skipDuplicates: true,
          })
        : { count: 0 };
      return { added: res.count, updated, removed: gone.length };
    });
    if (added || updated || removed) this.catalog.changed(clubId);
    if (added) {
      // Rasmlar darhol ko'rinsin: muqovalarni kutamiz, uzoq cho'zilsa qolgani fonda tugaydi
      const fill = this.icons.fillMissing(clubId).catch(() => 0);
      await Promise.race([fill, new Promise((r) => setTimeout(r, SYNC_COVER_WAIT_MS).unref())]);
    }
    return { added, updated, removed };
  }

  @Patch(':gameId')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(updateGameSchema)
  async update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('gameId', ParseUUIDPipe) gameId: string,
    @Body(new ZodValidationPipe(updateGameSchema)) body: UpdateGameInput,
  ) {
    const current = await this.catalog.game(clubId, gameId);
    // Rasmni admin o'zgartirsa — u endi qo'lda qo'yilgan (agent tegmaydi); o'zgarmagan bo'lsa manba qoladi
    const iconChanged = body.iconUrl !== undefined && body.iconUrl !== current.iconUrl;
    const game = await uniqueName(
      this.prisma.game.update({
        where: { id: gameId },
        data: {
          ...body,
          ...(iconChanged && { iconSource: body.iconUrl ? iconSourceOf(body.iconUrl) : null }),
        },
      }),
    );
    this.catalog.changed(clubId);
    return game;
  }

  /** O'yin rasmini fayl sifatida yuklash (`asset:<id>` → ochiq `GET /assets/:id`). */
  @Post(':gameId/icon')
  @AdminAuth(...MANAGERS)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_GAME_ICON_UPLOAD_BYTES, files: 1 } }),
  )
  async uploadIcon(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('gameId', ParseUUIDPipe) gameId: string,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
  ) {
    await this.catalog.game(clubId, gameId);
    if (!file) throw new BadRequestException('Fayl yuborilmadi (maydon nomi: file)');
    // JPG, PNG, GIF, BMP, TIFF, ICO → launcher uchun JPEG; WEBP o'zgarishsiz
    const cover = await normalizeCover(file.buffer);
    if (!cover) {
      throw new BadRequestException(
        "Rasm o'qilmadi. JPG, PNG, WEBP, GIF, BMP, TIFF yoki ICO fayl yuklang",
      );
    }
    const { data, mime } = cover;
    const game = await this.prisma.$transaction(async (tx) => {
      const current = await tx.game.findUniqueOrThrow({
        where: { id: gameId },
        select: { iconUrl: true },
      });
      const asset = await tx.clubAsset.create({
        data: {
          clubId,
          kind: 'GAME_ICON',
          mime,
          size: data.length,
          data: new Uint8Array(data),
        },
        select: { id: true },
      });
      // eski yuklangan rasm (asset:) bo'lsa — o'chiramiz
      const old = current.iconUrl;
      if (old?.startsWith(ASSET_BACKGROUND_PREFIX)) {
        await tx.clubAsset.deleteMany({
          where: { clubId, id: old.slice(ASSET_BACKGROUND_PREFIX.length) },
        });
      }
      return tx.game.update({
        where: { id: gameId },
        data: { iconUrl: ASSET_BACKGROUND_PREFIX + asset.id, iconSource: 'UPLOAD' },
      });
    });
    this.catalog.changed(clubId);
    return game;
  }
}

/** Bar menyusi: kategoriyalar va mahsulotlar. */
@ApiTags('menu')
@Controller('clubs/:clubId/menu')
export class MenuController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    private readonly inventory: InventoryService,
  ) {}

  /** To'liq menyu (nofaollar bilan) — admin uchun */
  @Get()
  @AdminAuth(...ANY_STAFF)
  list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.prisma.menuCategory.findMany({
      where: { clubId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        items: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: itemInclude },
      },
    });
  }

  @Post('categories')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(createMenuCategorySchema)
  async createCategory(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(createMenuCategorySchema)) body: CreateMenuCategoryInput,
  ) {
    const c = await uniqueName(this.prisma.menuCategory.create({ data: { ...body, clubId } }));
    this.catalog.changed(clubId);
    return c;
  }

  @Patch('categories/:categoryId')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(updateMenuCategorySchema)
  async updateCategory(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('categoryId', ParseUUIDPipe) categoryId: string,
    @Body(new ZodValidationPipe(updateMenuCategorySchema)) body: UpdateMenuCategoryInput,
  ) {
    await this.catalog.category(clubId, categoryId);
    const c = await uniqueName(
      this.prisma.menuCategory.update({ where: { id: categoryId }, data: body }),
    );
    this.catalog.changed(clubId);
    return c;
  }

  /** Mahsulot yoki combo (`components`). `stock` berilsa ombor hisobi yoqiladi (combo'da emas). */
  @Post('items')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(createMenuItemSchema)
  async createItem(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(createMenuItemSchema)) body: CreateMenuItemInput,
  ) {
    await this.catalog.category(clubId, body.categoryId);
    const { components, stock, ...data } = body;
    const isCombo = !!components && components.length > 0;
    const item = await this.prisma.$transaction(async (tx) => {
      const created = await tx.menuItem.create({
        data: { ...data, clubId, stock: isCombo ? null : (stock ?? null) },
      });
      if (isCombo) await this.inventory.setComponents(tx, clubId, created.id, components);
      else if (stock) await this.inventory.initial(tx, clubId, created.id, stock, admin.userId);
      return tx.menuItem.findUniqueOrThrow({ where: { id: created.id }, include: itemInclude });
    });
    this.catalog.changed(clubId);
    return item;
  }

  /** Kirim (har qanday xodim) yoki tuzatish (egasi/administrator) */
  @Post('items/:itemId/stock')
  @AuditAction((req) => 'menu.moveStock.' + String((req.body as { reason?: string })?.reason))
  @AdminAuth(...ANY_STAFF)
  @ApiZodBody(stockMoveSchema)
  async moveStock(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(stockMoveSchema)) body: StockMoveInput,
  ) {
    if (body.reason === 'ADJUST') {
      const staff = await this.prisma.staff.findUnique({
        where: { clubId_userId: { clubId, userId: admin.userId } },
        select: { role: true },
      });
      if (!staff || !MANAGERS.includes(staff.role)) {
        throw new ForbiddenException('Tuzatishni faqat egasi yoki administrator qiladi');
      }
    }
    const r = await this.inventory.move(clubId, itemId, admin.userId, body);
    if (r.availabilityChanged) this.catalog.changed(clubId);
    return { stock: r.stock };
  }

  @Get('stock-movements')
  @AdminAuth(...MANAGERS)
  movements(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Query(new ZodValidationPipe(stockMovementsQuerySchema)) q: StockMovementsQuery,
  ) {
    return this.inventory.movements(clubId, q.itemId, q.limit);
  }

  @Patch('items/:itemId')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(updateMenuItemSchema)
  async updateItem(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodValidationPipe(updateMenuItemSchema)) body: UpdateMenuItemInput,
  ) {
    const current = await this.catalog.item(clubId, itemId);
    if (body.categoryId) await this.catalog.category(clubId, body.categoryId);
    const { components, trackStock, ...data } = body;
    const item = await this.prisma.$transaction(async (tx) => {
      if (components !== undefined) {
        await this.inventory.setComponents(tx, clubId, itemId, components);
      }
      const isCombo = (await tx.comboComponent.count({ where: { comboId: itemId } })) > 0;
      // Ombor hisobi: yoqilsa 0 dan (miqdor — kirim bilan), o'chirilsa null; combo'da doim null
      const stock = isCombo
        ? null
        : trackStock === undefined
          ? undefined
          : trackStock
            ? (current.stock ?? 0)
            : null;
      // Yuklangan rasm boshqasiga (havola yoki null) almashsa — eski fayl o'chadi
      if (data.photoUrl !== undefined && data.photoUrl !== current.photoUrl) {
        await deleteOwnAsset(tx, clubId, current.photoUrl);
      }
      return tx.menuItem.update({
        where: { id: itemId },
        data: { ...data, ...(stock !== undefined && { stock }) },
        include: itemInclude,
      });
    });
    this.catalog.changed(clubId);
    return item;
  }

  /** Mahsulot rasmini kompyuterdan yuklash (`asset:<id>` → ochiq `GET /assets/:id`). */
  @Post('items/:itemId/photo')
  @AdminAuth(...MANAGERS)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_BACKGROUND_BYTES, files: 1 } }),
  )
  async uploadPhoto(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
  ) {
    const current = await this.catalog.item(clubId, itemId);
    if (!file) throw new BadRequestException('Fayl yuborilmadi (maydon nomi: file)');
    const mime = sniffImage(file.buffer);
    if (!mime) throw new BadRequestException('Faqat JPG, PNG yoki WEBP rasm');
    const item = await this.prisma.$transaction(async (tx) => {
      const asset = await tx.clubAsset.create({
        data: {
          clubId,
          kind: 'MENU_PHOTO',
          mime,
          size: file.size,
          data: new Uint8Array(file.buffer),
        },
        select: { id: true },
      });
      await deleteOwnAsset(tx, clubId, current.photoUrl);
      return tx.menuItem.update({
        where: { id: itemId },
        data: { photoUrl: ASSET_BACKGROUND_PREFIX + asset.id },
        include: itemInclude,
      });
    });
    this.catalog.changed(clubId);
    return item;
  }
}

/** Klubning o'zi yuklagan rasmi (`asset:<id>`) bo'lsa — o'chiradi; tashqi havolaga tegmaydi. */
async function deleteOwnAsset(
  tx: Prisma.TransactionClient,
  clubId: string,
  value: string | null,
): Promise<void> {
  if (!value?.startsWith(ASSET_BACKGROUND_PREFIX)) return;
  await tx.clubAsset.deleteMany({
    where: { clubId, id: value.slice(ASSET_BACKGROUND_PREFIX.length) },
  });
}
