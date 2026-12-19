import { rewriteCommand } from '../../lib/rate-limit/redis-script-compat';

/** Rewrites a REST request body: one command for `/`, a list of commands for `/pipeline` and `/multi-exec`. */
export function rewriteBody(pathname: string, body: unknown, shaMap: Map<string, string>): unknown {
  const path = pathname.replace(/\/+$/, '');
  if (path === '/pipeline' || path === '/multi-exec') {
    return Array.isArray(body) ? body.map((command) => rewriteCommand(command, shaMap)) : body;
  }
  return rewriteCommand(body, shaMap);
}
