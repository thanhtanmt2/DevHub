// Quy ước viết mã phía máy chủ (Node.js, CommonJS). Giải thích từng quy ước: CONTRIBUTING.md ở thư mục gốc.
const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  // Không kiểm tra: thư viện, tệp người dùng tải lên, báo cáo coverage sinh tự động
  { ignores: ['node_modules/', 'uploads/', 'uploads-seed/', 'coverage/', 'reports/'] },
  js.configs.recommended,
  {
    files: ['**/*.{js,cjs}'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: globals.node },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'no-var': 'error',
      'prefer-const': ['error', { destructuring: 'all' }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^(_|req$|res$|next$)', caughtErrors: 'none', ignoreRestSiblings: true }],
      'no-control-regex': 'off', // diễn đàn cố ý lọc ký tự điều khiển khỏi nội dung người dùng nhập
      'unicode-bom': ['error', 'never'],
    },
  },
  { files: ['test/**/*.js'], languageOptions: { globals: globals.jest } },
];
