import { defineConfig } from 'vitest/config';
export default defineConfig({
  plugins: [
    {
      name: 'sql-text',
      enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('.sql'))
          return { code: 'export default ' + JSON.stringify(code), map: null };
      },
    },
  ],
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/runtime.test.ts'],
    testTimeout: 30000,
  },
});
