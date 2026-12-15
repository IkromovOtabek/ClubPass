/** Skaner natijasidan katalogga qo'shiladiganlar: yo'li ham, nomi ham katalogda yo'q (bir xil nom — bitta) */
export function newGamesFrom<T extends { name: string; exePath: string }>(
  scanned: T[],
  existing: { name: string; exePath: string }[],
): T[] {
  const names = new Set(existing.map((g) => g.name.trim().toLowerCase()));
  const paths = new Set(existing.map((g) => g.exePath.trim().toLowerCase()));
  const out: T[] = [];
  for (const g of scanned) {
    const name = g.name.trim();
    const n = name.toLowerCase();
    const p = g.exePath.trim().toLowerCase();
    if (!name || names.has(n) || paths.has(p)) continue;
    names.add(n);
    paths.add(p);
    out.push({ ...g, name });
  }
  return out;
}
