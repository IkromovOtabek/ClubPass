import type { WalletHold } from '@prisma/client';
import { holdStateSchema, type HoldState } from '@clubpass/shared';

/** Glavniydan kelgan oxirgi holat */
export const holdStateOf = (h: Pick<WalletHold, 'state'>): HoldState | null =>
  h.state === null ? null : holdStateSchema.parse(h.state);

/** Holat bo'yicha sarflangani: o'yin vaqti va bar */
export function holdSpent(s: HoldState | null) {
  let main = BigInt(s?.main ?? 0);
  let bonus = BigInt(s?.bonus ?? 0);
  for (const o of s?.orders ?? []) {
    main += BigInt(o.main);
    bonus += BigInt(o.bonus);
  }
  return { main, bonus, total: main + bonus };
}
