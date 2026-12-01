import {
  Body,
  ConflictException,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import {
  createGameSchema,
  createMenuCategorySchema,
  createMenuItemSchema,
  updateGameSchema,
  updateMenuCategorySchema,
  updateMenuItemSchema,
  type CreateGameInput,
  type CreateMenuCategoryInput,
  type CreateMenuItemInput,
  type UpdateGameInput,
  type UpdateMenuCategoryInput,
  type UpdateMenuItemInput,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth, MANAGERS } from '../auth/decorators';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogService } from './catalog.service';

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
    const game = await uniqueName(this.prisma.game.create({ data: { ...body, clubId } }));
    this.catalog.changed(clubId);
    return game;
  }

  @Patch(':gameId')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(updateGameSchema)
  async update(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('gameId', ParseUUIDPipe) gameId: string,
    @Body(new ZodValidationPipe(updateGameSchema)) body: UpdateGameInput,
  ) {
    await this.catalog.game(clubId, gameId);
    const game = await uniqueName(this.prisma.game.update({ where: { id: gameId }, data: body }));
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
  ) {}

  /** To'liq menyu (nofaollar bilan) — admin uchun */
  @Get()
  @AdminAuth(...ANY_STAFF)
  list(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.prisma.menuCategory.findMany({
      where: { clubId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { items: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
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

  @Post('items')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(createMenuItemSchema)
  async createItem(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body(new ZodValidationPipe(createMenuItemSchema)) body: CreateMenuItemInput,
  ) {
    await this.catalog.category(clubId, body.categoryId);
    const item = await this.prisma.menuItem.create({ data: { ...body, clubId } });
    this.catalog.changed(clubId);
    return item;
  }

  @Patch('items/:itemId')
  @AdminAuth(...MANAGERS)
  @ApiZodBody(updateMenuItemSchema)
  async updateItem(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodValidationPipe(updateMenuItemSchema)) body: UpdateMenuItemInput,
  ) {
    await this.catalog.item(clubId, itemId);
    if (body.categoryId) await this.catalog.category(clubId, body.categoryId);
    const item = await this.prisma.menuItem.update({ where: { id: itemId }, data: body });
    this.catalog.changed(clubId);
    return item;
  }
}
