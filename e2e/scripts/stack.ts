import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

import { apiUrl, webUrl, environment } from '../lib/environment.js';

// Preparation completes before the API/web readiness probes can hit an unmigrated schema.
await import('./prepare.js');

const children: ChildProcess[] = [];
let stopping = false;
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => process.exit(code), 1000).unref();
}
function start(args: string[], cwd: string, extra: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...environment, ...extra },
    stdio: 'inherit',
    windowsHide: true,
  });
  children.push(child);
  child.once('error', (error) => {
    console.error(error.message);
    shutdown(1);
  });
  child.once('exit', (code) => {
    if (!stopping) shutdown(code || 1);
  });
  return child;
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => shutdown());

start(['dist/start-api.js'], resolve('.'), {
  PORT: new URL(apiUrl).port,
});
start(['dist/start-worker.js'], resolve('.'));
const web = new URL(webUrl);
const webApp = resolve('../apps/web');
if (environment.E2E_WEB_MODE === 'production') {
  // Serve the standalone build exactly as apps/web/Dockerfile assembles it.
  const standalone = resolve(webApp, '.next/standalone/apps/web');
  cpSync(resolve(webApp, '.next/static'), resolve(standalone, '.next/static'), { recursive: true });
  cpSync(resolve(webApp, 'public'), resolve(standalone, 'public'), { recursive: true });
  start(['server.js'], standalone, {
    NODE_ENV: 'production',
    HOSTNAME: web.hostname,
    PORT: web.port,
  });
} else {
  const nextRequire = createRequire(resolve(webApp, 'package.json'));
  start(
    [
      nextRequire.resolve('next/dist/bin/next'),
      'dev',
      '--hostname',
      web.hostname,
      '--port',
      web.port,
    ],
    webApp,
    { NODE_ENV: 'development' },
  );
}
