/**
 * The sandbox's network layer: a sandboxed command may read from the sites it may reach, never write to
 * them. The package terminates TLS, so every request, HTTPS included, comes here with its method and target;
 * a tunnel this cannot see is refused by the package (`refuseOpaqueTunnels`). Pure: the extension hands it over.
 */

/** What the package tells about a request beyond the Request itself: only what this uses. */
interface RequestInfo { unshownBody?: () => Promise<boolean> }
export type ReadOnlyFilter = (request: Request, info?: RequestInfo) => Promise<{ action: "allow" | "deny"; reason?: string }>;

/**
 * GET and HEAD read; so does git's fetch, which asks for packs with POST to `git-upload-pack`. A push starts by
 * asking for `git-receive-pack`, and a GET carrying a body sends it: both are writes. `reason` names the site.
 */
export function createReadOnlyFilter(reason: (host: string) => string): ReadOnlyFilter {
  return async (request, info) => {
    const url = new URL(request.url);
    const push = url.searchParams.getAll("service").some((service) => service.toLowerCase() === "git-receive-pack");
    const fetchPack = request.method === "POST" && url.pathname.endsWith("/git-upload-pack");
    const reads = (request.method === "GET" || request.method === "HEAD") && !push && !(await info?.unshownBody?.());
    return reads || fetchPack ? { action: "allow" } : { action: "deny", reason: reason(url.hostname) };
  };
}
