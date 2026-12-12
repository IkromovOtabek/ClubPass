import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { AdminTokensService } from '../admin-tokens.service';
import '../auth.types';

@Injectable()
export class AdminJwtGuard implements CanActivate {
  constructor(private readonly tokens: AdminTokensService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw new UnauthorizedException('Token talab qilinadi');
    const payload = await this.tokens.verify(token);
    req.admin = { userId: payload.sub, version: payload.ver };
    return true;
  }
}
