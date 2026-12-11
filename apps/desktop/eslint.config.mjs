import base from '@clubpass/config/eslint';
import globals from 'globals';

export default [
  { ignores: ['dist/**', 'release/**'] },
  ...base,
  {
    files: ['src/setup/**/*.ts'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['scripts/**/*.cjs', '*.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
];
