import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

// Ce fichier ne configure que les tests unitaires : les tests e2e utilisent
// Playwright directement (voir playwright.config.ts et `mise test:e2e`).
// Le plugin de test WXT (API navigateur factices, alias) n'est utile que ici.
export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    name: 'unit',
    include: ['tests/unit/**/*.spec.js'],
    setupFiles: ['./vitest.setup.ts'],
  },
});
