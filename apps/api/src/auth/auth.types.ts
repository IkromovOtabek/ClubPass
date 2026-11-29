import type { User } from '@prisma/client';

export interface AdminPrincipal {
  userId: string;
}

export interface AdminJwtPayload {
  sub: string;
  typ: 'admin';
}

declare module 'express' {
  interface Request {
    admin?: AdminPrincipal;
    tgUser?: User;
  }
}
