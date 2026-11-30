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

/**
 * What the public page's lab view hands over in a link to this page: the interface language
 * chosen there (`lang=uk|en`; the two pages are different sites and do not share the stored
 * choice) and, for "Edit", that the tiles open in edit mode (`edit=1`).
 */
export interface Handoff {
  lang: "uk" | "en" | null;
  edit: boolean;
}

export function parseHandoff(hash: string): Handoff {
  const q = hash.indexOf("?");
  const params = new URLSearchParams(q === -1 ? "" : hash.slice(q + 1));
  const lang = params.get("lang");
  return {
    lang: lang === "uk" || lang === "en" ? lang : null,
    edit: params.get("edit") === "1",
  };
}

/** The hash without the handoff parameters (they act once, then leave the address). */
export function withoutHandoff(hash: string): string {
  const q = hash.indexOf("?");
  if (q === -1) return hash;
  const params = new URLSearchParams(hash.slice(q + 1));
  params.delete("lang");
  params.delete("edit");
  const rest = params.toString();
  return rest ? `${hash.slice(0, q)}?${rest}` : hash.slice(0, q);
}

/** The query a link from the public page carries. */
export function handoffQuery(lang: "uk" | "en", edit = false): string {
  return `?${edit ? "edit=1&" : ""}lang=${lang}`;
}
