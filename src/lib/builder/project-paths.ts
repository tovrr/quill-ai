/** Names that Windows keeps for devices, with or without an extension, and the folder of Git itself. */
const RESERVED = /^(?:(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)\s*(?:\.|$)|(?:\.git|git~\d+)$)/i;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

/** After the name, not before it: Next.js gives no address to a folder that starts with "_". */
const mark = (name: string) => name.replace(/^\.?[^.]+/, "$&_");

function segment(text: string): string {
  // Windows drops the dots and spaces at the end of a name.
  const name = text.replace(INVISIBLE, "").replace(/[<>:"|?*]/g, "_").trim().replace(/[. ]+$/, "");
  return RESERVED.test(name) ? mark(name) : name;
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
  const entries = Object.entries(files);
  // On most computers, a.txt and A.txt are one file: the one that had this name keeps it.
  const taken = new Set(entries.filter(([path]) => projectPath(path) === path).map(([path]) => path.toLowerCase()));
  return Object.fromEntries(
    entries.map(([path, content]) => {
      let name = projectPath(path);
      if (name === path) return [name, content];
      while (taken.has(name.toLowerCase())) name = name.replace(/[^/]*$/, mark);
      taken.add(name.toLowerCase());
      return [name, content];
    }),
  );
}
