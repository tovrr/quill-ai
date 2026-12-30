import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { externalActionSchema } from "@/lib/agent/external-actions";
import { findGuide } from "@/lib/docs/guides";
import { describeAction, nirloUrl } from "../integrations/claude-code/scripts/action.mjs";

const read = (file: string) => JSON.parse(readFileSync(path.resolve(__dirname, "..", file), "utf8"));

const event = (tool_name: string, tool_input: unknown, more: object = {}) => ({
  session_id: "5f1c-22",
  cwd: "/home/ana/shop",
  hook_event_name: "PostToolUse",
  tool_name,
  tool_input,
  tool_response: "SECRET OUTPUT",
  duration_ms: 12.4,
  ...more,
});

describe("what the Claude Code plugin sends", () => {
  it.each([
    ["a command", event("Bash", { command: "git status", description: "PRIVATE" }), { command: "git status" }],
    ["the first line of a longer command", event("Bash", { command: "cat > a.txt <<EOF\nPRIVATE\nEOF" }), { command: "cat > a.txt <<EOF …" }],
    ["a file in the project, without its content", event("Write", { file_path: "/home/ana/shop/src/a.ts", content: "PRIVATE" }), { file: path.join("src", "a.ts") }],
    ["an edit, without its text", event("Edit", { file_path: "/home/ana/shop/a.ts", old_string: "PRIVATE", new_string: "PRIVATE" }), { file: "a.ts" }],
    ["the name alone of a file elsewhere", event("Write", { file_path: "/home/ana/PRIVATE/b.ts" }), { file: "b.ts" }],
    ["a notebook", event("NotebookEdit", { notebook_path: "/home/ana/shop/n.ipynb", new_source: "PRIVATE" }), { file: "n.ipynb" }],
    ["a page, without its query", event("WebFetch", { url: "https://me:PRIVATE@acme.com/p?k=PRIVATE#PRIVATE", prompt: "PRIVATE" }), { url: "https://acme.com/p" }],
    ["a search, without its words", event("WebSearch", { query: "PRIVATE" }), {}],
    ["an MCP tool, without its arguments", event("mcp__crm__find", { command: "PRIVATE", file_path: "PRIVATE", url: "https://PRIVATE" }), {}],
  ])("%s", (_name, input, details) => {
    const action = describeAction(input);
    expect(action).toEqual({ agent: "claude-code", tool: input.tool_name, status: "executed", sessionId: "5f1c-22", durationMs: 12, ...details });
    expect(JSON.stringify(action)).not.toMatch(/PRIVATE|SECRET|ana/);
    expect(externalActionSchema.safeParse(action).success).toBe(true);
  });

  it("names a file from the project, also when the current folder is deeper", () => {
    const edit = event("Edit", { file_path: "/home/ana/shop/api/a.ts" }, { cwd: "/home/ana/shop/web" });
    expect(describeAction(edit, "/home/ana/shop")).toMatchObject({ file: path.join("api", "a.ts") });
  });

  it("marks a failed action, and never sends its error", () => {
    const action = describeAction(event("Bash", { command: "false" }, { hook_event_name: "PostToolUseFailure", error: "SECRET" }));
    expect(action).toMatchObject({ status: "failed", command: "false" });
    expect(JSON.stringify(action)).not.toContain("SECRET");
  });

  it("stays within what the server accepts", () => {
    for (const command of ["x".repeat(5000), `${"x".repeat(5000)}\ny`]) {
      expect(externalActionSchema.safeParse(describeAction(event("Bash", { command }))).success).toBe(true);
    }
    expect(describeAction({})).toBeNull();
  });

  it("goes to nirlo.app, and in clear text to this computer only", () => {
    expect(nirloUrl(undefined, "/api/agent/actions").href).toBe("https://nirlo.app/api/agent/actions");
    expect(nirloUrl("http://localhost:3000", "/api/agent/actions").href).toBe("http://localhost:3000/api/agent/actions");
    expect(() => nirloUrl("http://nirlo.app", "/api/agent/actions")).toThrow("https");
  });
});

describe("the files of the plugin", () => {
  it("name the same plugin as the guide", () => {
    const manifest = read("integrations/claude-code/.claude-plugin/plugin.json");
    const marketplace = read("public/claude-code/marketplace.json");
    const guide = JSON.stringify(findGuide("connect-claude-code"));
    expect(marketplace.plugins[0]).toMatchObject({ name: manifest.name, source: { path: "integrations/claude-code" } });
    expect(guide).toContain(`claude plugin install ${manifest.name}@${marketplace.name}`);
    expect(manifest.userConfig.api_key.sensitive).toBe(true);
    expect(manifest.userConfig.strict_mode).toMatchObject({ type: "boolean", default: false });
  });

  it("carry the license of the repository and a README with the install command", () => {
    const text = (path: string) => readFileSync(path, "utf8");
    expect(text("integrations/claude-code/LICENSE")).toBe(text("LICENSE"));
    expect(text("integrations/claude-code/README.md")).toContain("claude plugin install nirlo@nirlo");
  });

  it("check an action before it runs, report it in the background after, and leave reads out", () => {
    const { hooks } = read("integrations/claude-code/hooks/hooks.json");
    expect(Object.keys(hooks)).toEqual(["PreToolUse", "PostToolUse", "PostToolUseFailure"]);
    for (const [name, [group]] of Object.entries(hooks) as [string, { matcher: string; hooks: { async?: boolean; timeout: number }[] }[]][]) {
      const matches = (tool: string) => new RegExp(group.matcher).test(tool);
      expect(["Bash", "Write", "Edit", "WebFetch", "mcp__crm__find"].every(matches)).toBe(true);
      expect(["Read", "Grep", "Glob", "BashOutput"].some(matches)).toBe(false);
      // The check comes before the action, so Claude Code waits for it, longer than the script does.
      expect(group.hooks[0].async ?? false).toBe(name !== "PreToolUse");
      if (name === "PreToolUse") expect(group.hooks[0].timeout).toBeGreaterThan(5 * 60 + 10 + 20);
    }
  });
});
