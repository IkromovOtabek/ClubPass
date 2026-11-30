import react from '@vitejs/plugin-react';
import { config as loadEnv } from 'dotenv';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { devInitDataPlugin } from './dev-init-data';

// Root .env (API bilan umumiy): API manzili va dev initData uchun bot tokeni
loadEnv({ path: path.resolve(__dirname, '../../.env'), quiet: true });
const apiPort = process.env.API_PORT ?? '4000';

export default defineConfig({
  plugins: [react(), devInitDataPlugin(process.env.TELEGRAM_BOT_TOKEN)],
  server: {
    port: 5173,
    strictPort: true,
    // Haqiqiy Telegram'da sinash: ngrok yoki cloudflared tunneli shu dev serverga
    allowedHosts: ['.ngrok-free.app', '.ngrok.app', '.ngrok.io', '.trycloudflare.com'],
    proxy: {
      // Mini App API'ga /api orqali murojaat qiladi — bitta tunnel yetarli
      '/api': {
        target: 'http://localhost:' + apiPort,
        rewrite: (p) => p.replace(/^\/api/, ''),
      },
    },
  },
  // @clubpass/shared — CommonJS (API uchun); Vite uni ESM'ga o'giradi
  optimizeDeps: { include: ['@clubpass/shared/format'] },
  build: { commonjsOptions: { include: [/packages\/shared/, /node_modules/] } },
  test: { globals: true, include: ['src/**/*.test.ts'] },
});
