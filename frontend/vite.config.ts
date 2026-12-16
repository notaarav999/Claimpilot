/// <reference types="vitest" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Development only. The browser talks to ONE origin (the dev server); these proxies forward to the compose stack:
//   /v1   -> the API                        (so no CORS is involved in development)
//   /idp  -> the mock token issuer          (its Host header must be the in-network name the API validates)
//   /s3   -> object storage for presigned URLs (the signature covers the Host header, so it is kept as-is)
// In production the frontend is served from the same origin as the API (or the API's CORS origins are configured).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/v1': { target: 'http://127.0.0.1:8940' },
      '/idp': {
        target: 'http://127.0.0.1:8941',
        rewrite: (p) => p.replace(/^\/idp/, ''),
        headers: { host: 'oauth:8080' },
      },
      '/s3': {
        target: 'http://127.0.0.1:8943',
        rewrite: (p) => p.replace(/^\/s3/, ''),
        headers: { host: '127.0.0.1:8943' },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    coverage: { provider: 'v8', include: ['src/**/*.{ts,tsx}'], exclude: ['src/api/schema.d.ts', 'src/main.tsx', 'src/test/**'] },
  },
});
