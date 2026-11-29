import type { NextConfig } from 'next';
import path from 'node:path';
import { withRedact } from '@tanstack/redact/next';
// Import order matters: load the monorepo-root .env first, then validate.
// ESM evaluates static imports in declaration order.
import './load-root-env';
// Validate env vars at build time — fails fast on bad values.
import { env } from './src/env';

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  outputFileTracingIncludes: {
    '/blog/**': ['./content/blog/**/*.md'],
    '/d/*/social-card': ['./src/assets/fonts/*.ttf'],
    '/company/**': ['./content/company/**/*.md'],
  },
  // Transpile workspace packages consumed directly as TS source.
  transpilePackages: [
    '@repo/contracts',
    '@repo/ui',
    '@repo/logger',
    '@repo/config',
    '@repo/telemetry',
  ],
  images: {
    formats: ['image/avif', 'image/webp'],
  },
};

// Redact replaces only the browser React runtime; see ADR 0023.
export default env.WEB_RENDERER === 'redact' ? withRedact(nextConfig) : nextConfig;
