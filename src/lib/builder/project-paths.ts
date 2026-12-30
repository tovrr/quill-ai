/** Names that Windows keeps for devices, with or without an extension, and the folder of Git itself. */
const RESERVED = /^(?:(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)\s*(?:\.|$)|(?:\.git|git~\d+)$)/i;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

/**
 * The same name with a mark, always longer than `name`. The mark goes before the extension and not
 * at the start: Next.js gives no address to a folder that starts with "_".
 */
function marked(name: string, mark: string): string {
  let end = 0;
  while (name[end] === ".") end += 1;
  while (end < name.length && name[end] !== ".") end += 1;
  return name.slice(0, end) + mark + name.slice(end);
}

function segment(text: string): string {
  const name = text.replace(INVISIBLE, "").replace(/[<>:"|?*]/g, "_").trimStart();
  // Windows drops the dots and spaces at the end of a name.
  let end = name.length;
  while (end > 0 && /[.\s]/.test(name[end - 1])) end -= 1;
  const kept = name.slice(0, end);
  return RESERVED.test(kept) ? marked(kept, "_") : kept;
}

/**
 * A path of a project, inside its own folder and valid on every system. An ordinary path stays as
 * it is. Only the name changes: an import or a link to a renamed file has to be corrected by hand.
 */
export function projectPath(path: string): string {
  return path.split(/[\\/]+/).map(segment).filter(Boolean).join("/") || "file";
}

/** The files as they leave Nirlo (ZIP, setup script, GitHub): same contents, each under its own `projectPath`. */
export function withProjectPaths<T>(files: Record<string, T>): Record<string, T> {
  const entries = Object.entries(files).map(([path, content]) => ({ path, name: projectPath(path), content }));
  // On most computers, a.txt and A.txt are one file: the one that had this name keeps it.
  const taken = new Set(entries.filter(({ path, name }) => name === path).map(({ name }) => name.toLowerCase()));
  /** The last number tried for a name, so that a thousand files with one name do not start again at 1. */
  const tried = new Map<string, number>();

  return Object.fromEntries(
    entries.map(({ path, name, content }) => {
      if (name === path) return [name, content];
      const folder = name.slice(0, name.lastIndexOf("/") + 1);
      const file = name.slice(folder.length);
      const key = name.toLowerCase();
      let number = tried.get(key) ?? 0;
      let free = number ? folder + marked(file, `_${number}`) : name;
      // Each number gives another name: it ends after as many turns as there are files, at most.
      while (taken.has(free.toLowerCase())) {
        number += 1;
        free = folder + marked(file, `_${number}`);
      }
      tried.set(key, number);
      taken.add(free.toLowerCase());
      return [free, content];
    }),
  );
}
