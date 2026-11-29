import { listenOnLoopback } from './loopback.js';
import { installProviderDoubles } from './provider-doubles.js';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

listenOnLoopback();
installProviderDoubles(false);
await import(pathToFileURL(resolve('../apps/worker/dist/index.js')).href);
