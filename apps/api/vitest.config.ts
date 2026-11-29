import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC — NestJS dekoratorlari va emitDecoratorMetadata uchun kerak.
export default defineConfig({
  test: {
    globals: true,
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
