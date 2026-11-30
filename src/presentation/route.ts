/** The page and the device to focus, read from and written to the location hash. */

export type Page = "home" | "hosts" | "topology" | "arp";

export interface Route {
  page: Page;
  /** NetBox device id to scroll to and highlight once (`?focus=<id>`), or null. */
  focus: string | null;
}

const PATHS: Record<Page, string> = {
  home: "/",
  hosts: "/hosts",
  topology: "/topology",
  arp: "/arp",
};

/**
 * `#/` (Home, the tiles), `#/hosts`, `#/topology`, `#/arp`, the last two optionally with
 * `?focus=<deviceId>` (Hosts and Topology only). Older addresses keep working: `#/home` is Home,
 * and `#/?focus=<id>` (Hosts used to be the root) opens Hosts with that device.
 */
export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, "");
  const q = raw.indexOf("?");
  const path = (q === -1 ? raw : raw.slice(0, q)).replace(/\/+$/, "") || "/";
  const focus =
    q === -1 ? null : new URLSearchParams(raw.slice(q + 1)).get("focus");
  const legacyHosts = path === "/" && focus !== null;
  const page = legacyHosts
    ? "hosts"
    : path === "/home"
      ? "home"
      : ((Object.keys(PATHS) as Page[]).find((p) => PATHS[p] === path) ??
        "home");
  const valid = focus !== null && /^[\w-]{1,64}$/.test(focus);
  return {
    page,
    focus: (page === "hosts" || page === "topology") && valid ? focus : null,
  };
}

export function routeHash(page: Page, focus: string | null = null): string {
  const base = `#${PATHS[page]}`;
  return focus ? `${base}?focus=${encodeURIComponent(focus)}` : base;
}
