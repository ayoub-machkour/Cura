// Configuration ESLint officielle d'Expo (règles React, hooks, React Native, imports).
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  { ignores: ['dist/*', '.expo/*'] },
  { rules: { 'no-console': ['error', { allow: ['warn', 'error'] }] } },
  // Tests : jest.mock() impose require() dans ses fabriques de modules simulés.
  { files: ['src/test/**', 'src/**/*.test.{ts,tsx}'], rules: { '@typescript-eslint/no-require-imports': 'off' } },
]);
