import { describe, expect, it } from "vitest";
import { agentCheckSchema } from "@/lib/agent/external-actions";
import { findRisks } from "../integrations/claude-code/scripts/risks.mjs";

const risks = (command: string, tool = "Bash") => findRisks(tool, command).risks.join(" ");

describe("the commands that need care", () => {
  it.each([
    ["git push", "push"],
    ["git -C /x -c a=b push origin main", "push"],
    ['git add . && git commit -m "remove rm; vercel later" && git push -u origin x', "push"],
    ["git \\\n  push", "push"],
    ["timeout 60 git push", "push"],
    ['bash -c "git push"', "push"],
    ['echo "$(git push)"', "push"],
    ["echo it\\'s; git push", "push"],
    ["sudo rm -rf node_modules", "delete"],
    ['/bin/"rm" x || "rm" x', "delete"],
    ["find . -name '*.o' -delete", "delete"],
    ["find . -exec rm {} \\;", "delete"],
    ["ls | xargs -0 rm", "delete"],
    ["for f in *; do rm $f; done", "delete"],
    ["bash <<EOF\nrm -rf x\nEOF", "delete"],
    ['ssh me@host "rm -rf /x"', "delete"],
    ["git clean -fd", "delete"],
    ["npx vercel --prod", "deploy"],
    ["pnpm dlx vercel deploy", "deploy"],
    ["npm run deploy:prod", "deploy"],
    ["npm publish", "deploy"],
    ["gh pr merge 3 --squash", "deploy"],
    ["docker build . && docker push x/y", "deploy"],
    ["git push && rm a && vercel", "push delete deploy"],
  ])("%s", (command, expected) => expect(risks(command)).toBe(expected));

  it.each([
    "git status",
    "git stash push",
    "grep -r rm src",
    "vercel env pull",
    "npm run build",
    "gh pr create",
    "terraform plan",
    `git commit -m "$(cat <<'EOF'\nfix: x\n\nrm -rf old; git push\nEOF\n)"`,
    "cat > a.sh <<EOF\nrm -rf /\nEOF\nls",
  ])("leaves %s alone", (command) => expect(risks(command)).toBe(""));

  it("reads PowerShell too, and no other tool", () => {
    expect(risks('Remove-Item "C:\\a b\\"; git push', "PowerShell")).toBe("delete push");
    expect(risks("git push", "mcp__crm__run")).toBe("");
  });

  it("shows the lines found, and not the content of a file", () => {
    expect(findRisks("Bash", "cat > a <<EOF\nPRIVATE\nEOF\nrm b\nls").lines).toEqual(["rm b"]);
  });

  it("shows the part of a long line that matters, within what the server accepts", () => {
    const long = findRisks("Bash", `echo ${"x ".repeat(400)}; git push origin main`);
    expect(long.lines[0]).toContain("git push origin main");
    const many = findRisks("Bash", Array.from({ length: 30 }, (_, i) => `rm file${i} ${"y".repeat(400)}`).join("\n"));
    expect(many.lines.at(-1)).toBe("… +21");
    for (const found of [long, many]) {
      expect(agentCheckSchema.safeParse({ agent: "claude-code", tool: "Bash", ...found }).success).toBe(true);
    }
  });
});
