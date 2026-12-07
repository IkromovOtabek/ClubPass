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
import {
  orderActionSchema,
  ordersQuerySchema,
  type OrderActionInput,
  type OrdersQuery,
} from '@clubpass/shared';
import { ANY_STAFF, AdminAuth } from '../auth/decorators';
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
    return this.orders.list(clubId, query.status, query.limit);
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
