import type { User } from '@prisma/client';

export interface AdminPrincipal {
  userId: string;
  version: number;
}

export interface AdminJwtPayload {
  sub: string;
  typ: 'admin';
  ver: number;
  exp: number;
}

declare module 'express' {
  interface Request {
    admin?: AdminPrincipal;
    tgUser?: User;
  }
}
