/**
 * Oddiy CSV o'qish (import uchun): qo'shtirnoqli maydonlar, `""` ichidagi qo'shtirnoq,
 * ajratgich — birinchi qatordagi eng ko'p uchragan `;`, `,` yoki tab (Excel ruscha `;` ishlatadi).
 */
export function detectDelimiter(text: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const best = [';', ',', '\t']
    .map((d) => [d, first.split(d).length - 1] as const)
    .reduce((a, c) => (c[1] > a[1] ? c : a));
  return best[1] > 0 ? best[0] : ',';
}

export function parseCsv(text: string, delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((f) => f.trim()));
}

/** "12 500,50" / "12500.5" / "12 500 so'm" → tiyin satri; noto'g'ri yoki manfiy — null */
export function sumToTiyinLoose(raw: string): string | null {
  const s = raw.replace(/[^\d.,-]/g, '').replace(',', '.');
  if (s === '') return '0';
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  return (BigInt(whole!) * 100n + BigInt((frac + '00').slice(0, 2))).toString();
}
