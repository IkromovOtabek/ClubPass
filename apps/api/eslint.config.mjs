import base from '@clubpass/config/eslint';

export default [
  ...base,
  {
    rules: {
      // NestJS DI uchun class'lar bo'sh bo'lishi mumkin (module'lar)
      '@typescript-eslint/no-extraneous-class': 'off',
    },
  },
];
