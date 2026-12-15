import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { User } from '@prisma/client';
import {
  myOrdersQuerySchema,
  orderActionSchema,
  ordersQuerySchema,
  staffOrderCreateSchema,
  type MyOrdersQuery,
  type OrderActionInput,
  type OrdersQuery,
  type StaffOrderCreateInput,
} from '@clubpass/shared';
import type { AdminPrincipal } from '../auth/auth.types';
import {
  ANY_STAFF,
  AdminAuth,
  CurrentAdmin,
  CurrentTgUser,
  TelegramAuth,
} from '../auth/decorators';
import { ClubScopeService } from '../clubs/club-scope.service';
import { ApiZodBody, ApiZodQuery, ZodValidationPipe } from '../common/zod';
import { OrdersService } from './orders.service';
import { AuditAction } from '../audit/audit.interceptor';

/** Admin: buyurtmalar ro'yxati va holatini o'zgartirish (qabul, yetkazildi, naqd to'landi, bekor). */
@ApiTags('orders')
@Controller('clubs/:clubId/orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  @ApiZodQuery(ordersQuerySchema)
  list(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Query(new ZodValidationPipe(ordersQuerySchema)) query: OrdersQuery,
  ) {
    return this.orders.list(clubId, query);
  }

  @Post(':orderId/action')
  @AuditAction((req) => 'orders.action.' + String((req.body as { action?: string })?.action))
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...ANY_STAFF)
  @ApiZodBody(orderActionSchema)
  act(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(orderActionSchema)) body: OrderActionInput,
  ) {
    return this.orders.act(clubId, orderId, body);
  }
}

/** Admin: PC'dagi faol sessiya mijoziga buyurtma yozish (to'lov sessiya turidan). */
@ApiTags('orders')
@Controller('clubs/:clubId/pcs/:pcId/orders')
export class PcOrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly scope: ClubScopeService,
  ) {}

  @Post()
  @AuditAction('orders.createByStaff')
  @AdminAuth(...ANY_STAFF)
  @ApiZodBody(staffOrderCreateSchema)
  async create(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('pcId', ParseUUIDPipe) pcId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(staffOrderCreateSchema)) body: StaffOrderCreateInput,
  ) {
    await this.scope.pc(clubId, pcId);
    return this.orders.createByStaff(clubId, pcId, admin.userId, body);
  }
}

/** Mini App «Buyurtmalarim»: mijozning buyurtmalari (o'zi yoki xodim yozgan). */
@ApiTags('orders')
@TelegramAuth()
@Controller('me/orders')
export class MyOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @ApiZodQuery(myOrdersQuerySchema)
  list(
    @CurrentTgUser() user: User,
    @Query(new ZodValidationPipe(myOrdersQuerySchema)) query: MyOrdersQuery,
  ) {
    return this.orders.listForUser(user.id, query.limit);
  }
}
