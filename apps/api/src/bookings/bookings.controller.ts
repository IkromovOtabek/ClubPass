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
  adminBookingsQuerySchema,
  adminCreateBookingSchema,
  bookingSlotSchema,
  cancelBookingSchema,
  createBookingSchema,
  type AdminBookingsQuery,
  type AdminCreateBookingInput,
  type BookingSlotQuery,
  type CancelBookingInput,
  type CreateBookingInput,
} from '@clubpass/shared';
import {
  ANY_STAFF,
  AdminAuth,
  CurrentAdmin,
  CurrentTgUser,
  TelegramAuth,
} from '../auth/decorators';
import type { AdminPrincipal } from '../auth/auth.types';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { zonedRange } from '../common/zoned-date';
import { PrismaService } from '../prisma/prisma.service';
import { BookingsService } from './bookings.service';

/** Mini App: klublar katalogi, bo'sh joy, bron qilish va bekor qilish. */
@ApiTags('bookings')
@Controller('me/bookings')
@TelegramAuth()
export class MeBookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Get()
  list(@CurrentTgUser() user: User) {
    return this.bookings.listForUser(user.id);
  }

  @Get('clubs')
  clubs() {
    return this.bookings.catalog();
  }

  @Get('availability')
  availability(@Query(new ZodValidationPipe(bookingSlotSchema)) q: BookingSlotQuery) {
    return this.bookings.availability(q);
  }

  @Post()
  @ApiZodBody(createBookingSchema)
  create(
    @CurrentTgUser() user: User,
    @Body(new ZodValidationPipe(createBookingSchema)) body: CreateBookingInput,
  ) {
    return this.bookings.createForUser(user.id, body);
  }

  @Post(':bookingId/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentTgUser() user: User, @Param('bookingId', ParseUUIDPipe) bookingId: string) {
    return this.bookings.cancelByUser(user.id, bookingId);
  }
}

/** Admin: klub bronlari (kun bo'yicha yoki yaqin 24 soat), telefon orqali bron, bekor qilish. */
@ApiTags('bookings')
@Controller('clubs/:clubId/bookings')
export class ClubBookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @AdminAuth(...ANY_STAFF)
  async list(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Query(new ZodValidationPipe(adminBookingsQuerySchema)) q: AdminBookingsQuery,
  ) {
    let range: { gte: Date; lt: Date } | null = null;
    if (q.date) {
      const club = await this.prisma.club.findUniqueOrThrow({
        where: { id: clubId },
        select: { timezone: true },
      });
      range = zonedRange(q.date, q.date, club.timezone);
    }
    return this.bookings.listForClub(clubId, q.date, range);
  }

  @Post()
  @AdminAuth(...ANY_STAFF)
  @ApiZodBody(adminCreateBookingSchema)
  create(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(adminCreateBookingSchema)) body: AdminCreateBookingInput,
  ) {
    return this.bookings.createByStaff(clubId, admin.userId, body);
  }

  @Post(':bookingId/cancel')
  @HttpCode(HttpStatus.OK)
  @AdminAuth(...ANY_STAFF)
  @ApiZodBody(cancelBookingSchema)
  cancel(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body(new ZodValidationPipe(cancelBookingSchema)) body: CancelBookingInput,
  ) {
    return this.bookings.cancelByStaff(clubId, bookingId, body.reason);
  }
}
