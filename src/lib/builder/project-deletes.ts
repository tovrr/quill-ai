/**
 * Which files an answer may remove from a project. The model also removes files that it finds useless,
 * such as "public/_redirects", which no code names. So its word is not enough: a file stays, unless
 * the user named it, or the answer itself made it useless.
 */

type Files = Record<string, string>;

const withoutExtension = (path: string) => path.replace(/(?<=[^/])\.[^./]+$/, "");
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

const NEXT_FILE = /^(?:src\/)?app\/(?:(.*)\/)?(page|route|layout|template|loading|error|not-found|default)\.[jt]sx?$/;
const PAGES_FILE = /^(?:src\/)?pages\/(.+)\.[jt]sx?$/;

/** The address and the role of a Next.js file: two files with the same ones break the build. */
function routeOf(path: string): { address: string; role: string } | null {
  const app = NEXT_FILE.exec(path);
  if (app) {
    const segments = (app[1] ?? "").split("/").filter((segment) => segment && !/^\(.*\)$/.test(segment));
    return { address: `/${segments.join("/")}`, role: app[2] };
  }
  const page = PAGES_FILE.exec(path)?.[1];
  if (!page || page.startsWith("_")) return null;
  return { address: `/${page.replace(/(?:^|\/)index$/, "")}`, role: page.startsWith("api/") ? "route" : "page" };
}

/** What stays the same when a file moves to another folder or gets another extension. */
function identityOf(path: string): string {
  const route = routeOf(path);
  if (route) return `${route.role} ${route.address}`;
  const name = withoutExtension(path);
  return baseName(name) === "index" ? name : baseName(name);
}

function wordsOf(text: string): string[] {
  return text
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** "Remove the contact page" names "app/contact/page.tsx". */
function isNamed(path: string, requestWords: ReadonlySet<string>): boolean {
  const route = routeOf(path);
  const isPage = route !== null && route.role !== "not-found";
  const words = wordsOf(isPage ? baseName(route.address) : baseName(withoutExtension(path)));
  return words.length > 0 && words.every((word) => requestWords.has(word));
}

/** The files and the addresses that a code names: imports, links, images. */
const NAMED_PATH = /["'`(]((?:\.{0,2}|@|~)\/[^"'`()\n]{0,300})["'`)]/g;

function resolvePath(folder: string, path: string): string {
  const parts = folder ? folder.split("/") : [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/** The names a file answers to, in the form that `usesOf` gives. */
function namesOf(path: string): string[] {
  const names = [path, withoutExtension(path)];
  if (baseName(withoutExtension(path)) === "index") names.push(path.slice(0, Math.max(0, path.lastIndexOf("/"))));
  // "@/lib/a" is "src/lib/a" or "lib/a", and "/logo.png" is "public/logo.png".
  return names.flatMap((name) => [name, name.replace(/^(?:src|public)\//, "")]);
}

function usesOf(path: string, code: string): { files: Set<string>; links: string[] } {
  const files = new Set<string>();
  const links: string[] = [];
  const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  for (const [, raw] of code.matchAll(NAMED_PATH)) {
    const name = raw.replace(/[?#].*$/, "");
    if (name.startsWith(".")) files.add(resolvePath(folder, name));
    else files.add(resolvePath("", name.replace(/^[@~]/, "")));
    if (name.startsWith("/")) links.push(name.replace(/\$\{[^}]*\}?/g, "*"));
  }
  return { files, links };
}

function isLinkTo(address: string, link: string): boolean {
  const target = address.split("/").filter(Boolean);
  const parts = link.split("/").filter(Boolean);
  return target.length === parts.length && target.every((segment, index) => segment === parts[index] || /^\[.*\]$/.test(segment));
}

function packagesOf(files: Files): Set<string> {
  try {
    const { dependencies, devDependencies } = JSON.parse(files["package.json"] ?? "{}") as Record<string, object | undefined>;
    return new Set([...Object.keys(dependencies ?? {}), ...Object.keys(devDependencies ?? {})]);
  } catch {
    return new Set();
  }
}

/** The answer writes a new file that takes the place of this one: "App.jsx" becomes "App.tsx". */
export function isReplaced(path: string, before: Files, after: Files): boolean {
  return Object.keys(after).some((name) => !Object.hasOwn(before, name) && identityOf(name) === identityOf(path));
}

/**
 * Among the files that an answer removes, those that may go. `before` is the project, `after` is the
 * same with the files that the answer writes, and `request` is what the user asked.
 */
export function allowedDeletes(asked: readonly string[], before: Files, after: Files, request: string): string[] {
  const requestWords = new Set(wordsOf(request));
  const packages = packagesOf(after);
  const removedPackages = [...packagesOf(before)].filter((name) => !packages.has(name));
  const usesBefore = Object.entries(before).map(([path, code]) => ({ path, ...usesOf(path, code) }));
  const usesAfter = Object.entries(after).map(([path, code]) => ({ path, ...usesOf(path, code) }));

  const isImported = (path: string, uses: typeof usesBefore) => uses.some((use) => use.path !== path && namesOf(path).some((name) => use.files.has(name)));
  const isLinked = (path: string, uses: typeof usesBefore) => {
    const route = routeOf(path);
    return route?.role === "page" && uses.some((use) => use.path !== path && use.links.some((link) => isLinkTo(route.address, link)));
  };

  let allowed = [...new Set(asked)].filter((path) => Object.hasOwn(before, path));
  // A file that stays keeps the files it needs, so look again after each file that stays.
  for (;;) {
    const gone = new Set(allowed);
    const uses = usesAfter.filter((use) => !gone.has(use.path));
    const next = allowed.filter((path) => {
      if (isReplaced(path, before, after)) return true;
      if (isImported(path, uses)) return false;
      if (isNamed(path, requestWords)) return true;
      // The answer took away what used the file, or a package that the file needs.
      if ((isImported(path, usesBefore) || isLinked(path, usesBefore)) && !isLinked(path, uses)) return true;
      return removedPackages.some((name) => before[path].includes(name));
    });
    if (next.length === allowed.length) return allowed;
    allowed = next;
  }
}
