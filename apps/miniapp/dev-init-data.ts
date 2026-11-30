import { createHmac } from 'node:crypto';
import type { Plugin } from 'vite';

/**
 * Faqat `vite dev`: Telegram'dan tashqarida (oddiy brauzerda) ishlash uchun
 * `GET /__dev/init-data?id=..&name=..` initData'ni .env'dagi bot tokeni bilan imzolaydi.
 * Xavfsizlik: faqat localhost'dan to'g'ridan-to'g'ri so'rovga javob beradi (ngrok orqali emas).
 */
export function devInitDataPlugin(botToken: string | undefined): Plugin {
  return {
    name: 'clubpass-dev-init-data',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/init-data', (req, res) => {
        const host = (req.headers.host ?? '').split(':')[0];
        const local = host === 'localhost' || host === '127.0.0.1';
        if (!botToken || !local || req.headers['x-forwarded-for']) {
          res.statusCode = 404;
          res.end();
          return;
        }
        const url = new URL(req.url ?? '/', 'http://localhost');
        const id = Number(url.searchParams.get('id') ?? '900000001');
        const params = new URLSearchParams();
        params.set('auth_date', String(Math.floor(Date.now() / 1000)));
        params.set(
          'user',
          JSON.stringify({
            id,
            first_name: url.searchParams.get('name') ?? 'Dev',
            language_code: 'uz',
          }),
        );
        const startParam = url.searchParams.get('startapp');
        if (startParam) params.set('start_param', startParam);
        const check = [...params.entries()]
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([k, v]) => k + '=' + v)
          .join('\n');
        const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
        params.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
        res.setHeader('content-type', 'text/plain');
        res.end(params.toString());
      });
    },
  };
}
