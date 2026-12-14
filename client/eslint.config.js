// Quy ước viết mã phía giao diện (React 18, ES Modules). Giải thích từng quy ước: CONTRIBUTING.md ở thư mục gốc.
import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

const shared = {
  'no-var': 'error',
  'prefer-const': ['error', { destructuring: 'all' }],
  eqeqeq: ['error', 'always', { null: 'ignore' }],
  'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
  'unicode-bom': ['error', 'never'],
};

export default [
  { ignores: ['node_modules/', 'dist/', 'reports/'] },
  js.configs.recommended,
  {
    files: ['src/**/*.{js,jsx}'],
    plugins: { react, 'react-hooks': reactHooks },
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    settings: { react: { version: '18.3' } },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      ...react.configs.flat.recommended.rules,
      ...react.configs.flat['jsx-runtime'].rules,
      ...shared,
      'react/prop-types': 'off', // dự án không dùng PropTypes
      'react/no-unescaped-entities': 'off', // dấu nháy trong câu tiếng Việt
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  { files: ['*.{js,cjs}', 'scripts/**/*.{js,cjs,mjs}'], languageOptions: { globals: globals.node }, rules: shared },
  { files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs' } },
];
