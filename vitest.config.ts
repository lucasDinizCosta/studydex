import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

/**
 * Configuração dos testes.
 *
 * `testTimeout` generoso porque os testes de integração abrem PDFs reais do
 * acervo — alguns têm centenas de páginas.
 */
export default defineConfig({
  resolve: {
    alias: { '@shared': resolve('src/shared') },
  },
  test: {
    environment: 'node',
    testTimeout: 60_000,
    include: ['tests/**/*.test.ts'],
  },
});
