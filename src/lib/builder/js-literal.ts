/**
 * Reads a JavaScript object literal (the `tailwind.config = {...}` of a generated page) as data.
 * The page comes from a model, so nothing is ever evaluated: a function call, a variable or a
 * template with `${}` makes the whole literal unreadable, and the result is null.
 */
export function parseJsLiteral(source: string): unknown {
  return readJsLiteral(source)?.value ?? null;
}

/** The same, with the place where the literal ends in the source. */
export function readJsLiteral(source: string): { value: unknown; end: number } | null {
  let at = 0;
  let depth = 0;

  const fail = (): never => {
    throw new SyntaxError("Not a plain literal");
  };
  const skip = () => {
    const blank = /(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/y;
    blank.lastIndex = at;
    at += blank.exec(source)?.[0].length ?? 0;
  };
  const take = (pattern: RegExp): string | null => {
    pattern.lastIndex = at;
    const match = pattern.exec(source);
    if (!match) return null;
    at += match[0].length;
    return match[0];
  };
  const text = (): string => {
    const raw = take(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\$]|\\.|\$(?!\{))*`/y) ?? fail();
    return raw.slice(1, -1).replace(/\\(.)/g, (_, char: string) => (char === "n" ? "\n" : char === "t" ? "\t" : char));
  };
  const items = (close: string, read: () => void) => {
    at += 1;
    if ((depth += 1) > 50) fail();
    for (skip(); source[at] !== close; skip()) {
      read();
      skip();
      if (source[at] === ",") at += 1;
      else if (source[at] !== close) fail();
    }
    at += 1;
    depth -= 1;
  };
  const value = (): unknown => {
    skip();
    const char = source[at];
    if (char === "{") {
      const entries: [string, unknown][] = [];
      items("}", () => {
        const key = /["'`]/.test(source[at]) ? text() : (take(/[\w$]+/y) ?? fail());
        skip();
        if (source[at] !== ":") fail();
        at += 1;
        const entry = value();
        if (key !== "__proto__") entries.push([key, entry]);
      });
      return Object.fromEntries(entries);
    }
    if (char === "[") {
      const list: unknown[] = [];
      items("]", () => list.push(value()));
      return list;
    }
    if (char === '"' || char === "'" || char === "`") return text();
    const word = take(/-?(?:\d+\.?\d*|\.\d+)(?![\w$])|(?:true|false|null|undefined)(?![\w$])/y) ?? fail();
    return word === "true" ? true : word === "false" ? false : word === "null" ? null : word === "undefined" ? undefined : Number(word);
  };

  try {
    const read = value();
    return { value: read, end: at };
  } catch {
    return null;
  }
}
