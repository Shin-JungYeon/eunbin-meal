import {defineConfig} from 'vitest/config';

export default defineConfig({
  test: {environment: 'node'},
  server: {
    host: true,   // 0.0.0.0으로 열림
    port: 3000,
  },
});
