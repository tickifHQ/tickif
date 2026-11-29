import net from 'node:net';

const wildcardHosts = new Set([undefined, '', '0.0.0.0', '::']);

/**
 * The API and worker health server listen on every interface by default. The
 * launchers bind them to loopback so a test stack is never reachable from the network.
 */
export function listenOnLoopback() {
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (this: net.Server, ...args: unknown[]) {
    if (typeof args[0] !== 'number') return listen.apply(this, args as never);
    const callback = typeof args.at(-1) === 'function' ? args.at(-1) : undefined;
    const host = typeof args[1] === 'string' ? args[1] : undefined;
    return listen.call(
      this,
      { port: args[0], host: wildcardHosts.has(host) ? '127.0.0.1' : host },
      callback as () => void,
    );
  } as typeof listen;
}
