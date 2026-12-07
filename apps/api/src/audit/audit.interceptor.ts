import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { from, mergeMap, type Observable } from 'rxjs';
import '../auth/auth.types';
import { clientIp } from '../common/client-ip';
import { AuditService } from './audit.service';

const AUDIT_ACTION_KEY = 'auditAction';
const AUDIT_SKIP_KEY = 'auditSkip';

type ActionResolver = string | ((req: Request) => string);

/**
 * Amal nomini aniq berish. Funksiya bo'lsa — so'rovdan hisoblanadi
 * (masalan, `pcs.command.<type>`). Berilmasa nom `<controller>.<handler>` bo'ladi.
 */
export const AuditAction = (action: ActionResolver) => SetMetadata(AUDIT_ACTION_KEY, action);
/** Bu endpoint audit'ga yozilmaydi (shovqinli, xavfsiz amallar: chat javobi va h.k.). */
export const AuditSkip = () => SetMetadata(AUDIT_SKIP_KEY, true);

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `ClubBookingsController` → `bookings`, `PcsController` → `pcs`, `ClubsController` → `clubs`. */
export function controllerAuditName(className: string): string {
  const base = className.replace(/Controller$/, '').replace(/^Club(?=[A-Z])/, '');
  return base.charAt(0).toLowerCase() + base.slice(1);
}

/** Oxirgi `...Id` parametri (clubId'dan tashqari) — amal nishoni. */
function targetFromParams(params: Record<string, string>): { type: string; id: string } | null {
  const keys = Object.keys(params).filter((k) => k !== 'clubId' && k.endsWith('Id'));
  const key = keys[keys.length - 1];
  return key ? { type: key.slice(0, -2), id: params[key]! } : null;
}

function bodyReason(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const r = b['reason'] ?? b['note'];
  return typeof r === 'string' ? r : null;
}

/**
 * Global: klubga tegishli (`:clubId`), xodim (admin JWT) bajargan va muvaffaqiyatli tugagan
 * barcha yozuvchi so'rovlarni audit jurnaliga yozadi. Xato bo'lsa javob baribir qaytadi
 * (audit yozilmagani logga tushadi) — amal allaqachon bajarilgan.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<Request>();
    const clubId = req.params?.['clubId'];
    if (
      !WRITE_METHODS.has(req.method) ||
      !req.admin ||
      typeof clubId !== 'string' ||
      !UUID_RE.test(clubId) ||
      this.reflector.getAllAndOverride<boolean>(AUDIT_SKIP_KEY, [ctx.getHandler(), ctx.getClass()])
    ) {
      return next.handle();
    }
    const resolver = this.reflector.get<ActionResolver | undefined>(
      AUDIT_ACTION_KEY,
      ctx.getHandler(),
    );
    const action =
      typeof resolver === 'function'
        ? resolver(req)
        : (resolver ?? controllerAuditName(ctx.getClass().name) + '.' + ctx.getHandler().name);

    return next.handle().pipe(
      mergeMap((result) =>
        from(this.write(req, clubId, action, result).then(() => result)),
      ),
    );
  }

  private async write(req: Request, clubId: string, action: string, result: unknown) {
    const { clubId: _c, ...params } = (req.params ?? {}) as Record<string, string>;
    let target = targetFromParams(req.params as Record<string, string>);
    const resultId =
      result && typeof result === 'object' && typeof (result as { id?: unknown }).id === 'string'
        ? (result as { id: string }).id
        : null;
    if (!target && resultId) target = { type: action.split('.')[0]!, id: resultId };
    try {
      await this.audit.record({
        clubId,
        actorId: req.admin!.userId,
        action,
        targetType: target?.type ?? null,
        targetId: target?.id ?? null,
        data: {
          ...(Object.keys(params).length ? { params } : {}),
          ...(req.body && Object.keys(req.body as object).length ? { body: req.body } : {}),
          ...(resultId && resultId !== target?.id ? { resultId } : {}),
        },
        reason: bodyReason(req.body),
        ip: clientIp(req.socket?.remoteAddress, req.headers),
      });
    } catch (err) {
      this.logger.error('Audit yozilmadi: ' + action + ' — ' + String(err));
    }
  }
}
