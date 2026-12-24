import globals from 'globals'
import pluginJs from '@eslint/js'
import tseslint from 'typescript-eslint'
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended'
import prettier from 'eslint-plugin-prettier'
import nextPlugin from '@next/eslint-plugin-next'
import pluginQuery from '@tanstack/eslint-plugin-query'
import pluginJest from 'eslint-plugin-jest'
import pluginReact from 'eslint-plugin-react'
import pluginReactHooks from 'eslint-plugin-react-hooks'
import { fixupPluginRules } from '@eslint/compat'
import nodeSecurity from 'eslint-plugin-node-security'
import secureCoding from 'eslint-plugin-secure-coding'

const config = [
  {
    ignores: ['node_modules/**', '.next/**', 'out/**', 'build/**', 'next-env.d.ts', '.claude/**'],
  },
  {
    files: ['**/*.{js,mjs,cjs,ts,jsx,tsx}'],
    plugins: { prettier },
  },
  {
    ignores: [
      'dist',
      '.next',
      'scripts',
      'pnpm-lock.yml',
      'config',
      '*.png',
      '.pnpm-store',
      '.husky',
      '.devcontainer',
      '.gitignore',
      'coverage',
    ],
  },
  { languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } },
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
  ...pluginQuery.configs['flat/recommended'],
  pluginJs.configs.recommended,
  ...tseslint.configs.recommended,
  eslintPluginPrettierRecommended,
  {
    settings: {
      react: {
        version: 'detect',
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn', // or "error"
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },
  {
    plugins: {
      '@next/next': nextPlugin,
      react: fixupPluginRules(pluginReact),
      'react-hooks': fixupPluginRules(pluginReactHooks),
    },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
      ...pluginReact.configs.recommended.rules,
      ...pluginReact.configs['jsx-runtime'].rules,
      ...pluginReactHooks.configs.recommended.rules,
    },
  },
  {
    // Security rules (eslint-plugin-node-security, eslint-plugin-secure-coding)
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'node-security': nodeSecurity, 'secure-coding': secureCoding },
    rules: {
      // Secrets, tokens and keys written to logs or responses (the AUTH_SECRET startup log)
      'secure-coding/no-sensitive-data-exposure': 'error',
      // Unsanitised input written to logs (forged log lines)
      'secure-coding/no-log-injection': 'error',
      // Credentials, tokens or keys hardcoded in source
      'secure-coding/no-hardcoded-credentials': 'error',
      // Regexes with super-linear backtracking (ReDoS)
      'secure-coding/no-redos-vulnerable-regex': 'error',
      // RegExp built from a variable
      'secure-coding/no-unsafe-regex-construction': 'error',
      // Untrusted data passed to unsafe deserializers
      'secure-coding/no-unsafe-deserialization': 'error',
      // eval / new Function / vm on a non-literal string
      'node-security/detect-eval-with-expression': 'error',
      // child_process calls with a command built at runtime
      'node-security/detect-child-process': 'error',
      // Server-side requests to a URL built from request data (SSRF)
      'node-security/no-ssrf': 'error',
      // fs calls with a non-literal path (path traversal)
      'node-security/detect-non-literal-fs-filename': 'error',
      // rejectUnauthorized: false and other TLS-verification bypasses
      'node-security/no-self-signed-certs': 'error',
    },
  },
  {
    files: ['**/*.spec.js', '**/*.test.js'],
    plugins: { jest: pluginJest },
    languageOptions: {
      globals: pluginJest.environments.globals.globals,
    },
    rules: {
      'jest/no-disabled-tests': 'warn',
      'jest/no-focused-tests': 'error',
      'jest/no-identical-title': 'error',
      'jest/prefer-to-have-length': 'warn',
      'jest/valid-expect': 'error',
    },
  },
]

export default config
