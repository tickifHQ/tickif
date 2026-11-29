import { listenOnLoopback } from './loopback.js';
import { installProviderDoubles } from './provider-doubles.js';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

listenOnLoopback();
installProviderDoubles(true);
await import(pathToFileURL(resolve('../apps/api/dist/server.js')).href);
