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
    ["git reset --hard HEAD~1", "delete"],
    ["git checkout -- .", "delete"],
    ["git branch -D old", "delete"],
    ["gh repo delete a/b --yes", "delete"],
    ["gh api -X DELETE repos/a/b", "delete"],
    ["netlify sites:delete", "delete"],
    ["aws s3 rm s3://b --recursive", "delete"],
    ["aws --region eu-west-1 cloudformation delete-stack --stack-name x", "delete"],
    ["terraform destroy", "delete"],
    ["kubectl delete ns x", "delete"],
    ["docker volume rm x", "delete"],
    ["docker compose -f a.yml down -v", "delete"],
    ["npx prisma migrate reset", "delete"],
    ["npx prisma db push --accept-data-loss", "delete"],
    ["python3 manage.py flush", "delete"],
    ["bundle exec rails db:drop", "delete"],
    ["dd if=/dev/zero of=/dev/sda", "delete"],
    ["rsync -a --delete a b", "delete"],
    ['psql "$URL" -c "DROP TABLE users; SELECT 1"', "delete"],
    ["psql <<EOF\nselect 1;\nDELETE FROM users;\nEOF", "delete"],
    ["redis-cli FLUSHALL", "delete"],
    ["pulumi up", "deploy"],
    ["supabase db push", "deploy"],
    ["git push && rm a && vercel", "push delete deploy"],
    ["sudo -u bob rm x", "delete"],
    ["command rm x", "delete"],
    ["sudo -uroot rm -rf /x", "delete"],
    ["sudo -uroot git push", "push"],
    ["sudo -nuroot rm x", "delete"],
    ["sudo --new-option x rm y", "delete"],
    ["sudo --new-option rm y", "delete"],
    ["env -uFOOT git push", "push"],
    ["timeout -sKILL 60 git push", "push"],
    ["xargs -0n1 rm", "delete"],
    ["git push>/dev/null", "push"],
    [">log git push", "push"],
    ["> log git push", "push"],
    ["git push>/dev/null 2>&1", "push"],
    ["2>/dev/null rm y", "delete"],
    ["2> log rm y", "delete"],
    ["&>/dev/null git push", "push"],
    [">&2 git push", "push"],
    ["vercel>log --prod", "deploy"],
    ["<list xargs rm", "delete"],
    ["npm publish>>log", "deploy"],
    [">| log rm x", "delete"],
    [">|log git push", "push"],
    ["{fd}>log rm x", "delete"],
    ["{fd}> log rm x", "delete"],
    ["sudo -u bob {fd}>log rm x", "delete"],
    ['bash -c "{fd}>log rm x"', "delete"],
    ["bash -c '{fd}>log rm x'", "delete"],
    ["ssh h '{fd}>log git push'", "push"],
    ["eval '{fd}>log rm x'", "delete"],
    ["echo `{fd}>log rm x`", "delete"],
    ["{a[0]}>log rm x", "delete"],
    ["{a[$i]}> log git push", "push"],
    ["{a[b[0]]}>log rm x", "delete"],
    ["{a[b[c[0]]]}>log rm x", "delete"],
    ["git {a[${i}]}>log push", "push"],
    ["bash -c '{a[0]}>log rm x'", "delete"],
    ["A=\\\\>| log rm x", "delete"],
    ["A=\\\\\\\\>| log git push", "push"],
    ["echo \\>| rm x", "delete"],
    ['bash -c "\\\\>| git push"', "push"],
    ["echo `\\\\>| rm x`", "delete"],
    ["A=\\> git push", "push"],
    ["A=\\< git push>log", "push"],
    ["sudo -p \\> rm -rf x", "delete"],
    ["git -C \\2> push origin x", "push"],
    ["sudo -p a\\>b rm x", "delete"],
    ['git -C "my dir">log push', "push"],
    ['npm -w "my dir">log publish', "deploy"],
    ['gh -R "my dir">log pr merge', "deploy"],
    ['sudo -u "my dir">log rm x', "delete"],
    ['env -C "my dir">/dev/null rm x', "delete"],
    ['git -C "$(pwd)">log push', "push"],
    ["git -C ${DIR}>log push", "push"],
    ["> my\\ log rm x", "delete"],
    ["echo a \\>| rm x", "delete"],
    ["pnpm -w deploy", "deploy"],
    ["pnpm -w publish", "deploy"],
    ["pnpm -w exec vercel", "deploy"],
    ["pnpm -rw deploy", "deploy"],
    ["pnpm -wF web deploy", "deploy"],
    ["pnpm --new-option deploy", "deploy"],
    ["pnpm --new-option x deploy", "deploy"],
    ["npm -w app deploy", "deploy"],
    ["npm --workspace app publish", "deploy"],
    ["git --new-option x push", "push"],
    ["git -Capp push", "push"],
    ['git -C "$(git rev-parse --show-toplevel)" push', "push"],
    ["git -C ${DIR} push", "push"],
    ["ls | xargs -I {} git -C {} push", "push"],
    ['NODE_ENV="production" vercel --prod', "deploy"],
    ["docker --context x volume rm y", "delete"],
    ["gh -R a/b api -X DELETE x", "delete"],
    ["git push -- --dry-run", "push"],
    ["command -v vercel && vercel --prod", "deploy"],
    ["git push # --dry-run", "push"],
    ["git push -o --dry-run", "push"],
    ["git push --dry-run --no-dry-run", "push"],
    ["git push --dry-run && git push", "push"],
    ["gh -R a/b release delete v1", "delete"],
    ["sudo -nu bob rm x", "delete"],
    ["/usr/bin/sudo rm x", "delete"],
    ["env -u FOO A=b git push", "push"],
    ["timeout -s KILL 60 git push", "push"],
    ["nice -n 5 git push", "push"],
    ["ls | xargs -I % rm %", "delete"],
    ["npx vercel@latest --prod", "deploy"],
    ["npx --yes wrangler@3 deploy", "deploy"],
    ["npx -p wrangler wrangler deploy", "deploy"],
    ["npm exec --package vercel -- vercel --prod", "deploy"],
    ["pnpm --filter web deploy", "deploy"],
    ["pnpm --filter web exec vercel", "deploy"],
    ["npm --prefix app run deploy", "deploy"],
    ["npm run -w app deploy", "deploy"],
    ["yarn workspace web deploy", "deploy"],
    ["gh -R a/b pr merge 3", "deploy"],
    ["cat <<< x\nrm y", "delete"],
    ["echo $((1<<4))\nrm y", "delete"],
  ])("%s", (command, expected) => expect(risks(command)).toBe(expected));

  it.each([
    "git status",
    "git stash push",
    "grep -r rm src",
    "vercel env pull",
    "command -v rm",
    "command -v vercel",
    "gh pr create --title rm",
    "git push --dry-run origin main",
    "git push -n",
    "vercel --cwd app env pull",
    "pnpm --filter deploy build",
    "npm --prefix deploy run build",
    "sudo -u rm ls",
    "sudo -urm ls",
    "ls > rm",
    "ls >rm",
    "ls >| rm",
    "ls > my\\ rm",
    "echo \\> rm",
    "git push --dry-run -o a\\>b>/dev/null",
    "git push --dry-run>/dev/null",
    "vercel env pull>log",
    "npm -w deploy test",
    "npm run -w deploy build",
    "pnpm -Fdeploy build",
    "vercel --token ${TOKEN} env pull",
    "git --no-pager log push",
    "echo ${A:-rm}",
    "npx eslint@9 .",
    "npm run build",
    "gh pr create",
    "terraform plan",
    "npm rm lodash",
    "git reset HEAD a.ts",
    "git restore --staged .",
    "git checkout main",
    "docker compose down",
    "gh api repos/a/b",
    "aws s3 ls",
    "npx prisma migrate dev",
    "npx prisma format",
    'psql -c "select * from users"',
    'grep -r "DROP TABLE" src',
    "dd if=a of=/dev/null",
    `git commit -m "$(cat <<'EOF'\nfix: x\n\nrm -rf old; git push\nEOF\n)"`,
    "cat > a.sh <<EOF\nrm -rf /\nEOF\nls",
  ])("leaves %s alone", (command) => expect(risks(command)).toBe(""));

  it("reads PowerShell too, and no other tool", () => {
    expect(risks('Remove-Item "C:\\a b\\"; git push', "PowerShell")).toBe("delete push");
    expect(risks("> C:\\logs\\ rm x", "PowerShell")).toBe("delete");
    expect(risks("ls >| rm x", "PowerShell")).toBe("delete");
    expect(risks("git push>C:\\logs\\a.txt", "PowerShell")).toBe("push");
    expect(risks("git push", "mcp__crm__run")).toBe("");
  });

  it("tells when the lines are the whole command", () => {
    const whole = (command: string) => findRisks("Bash", command).whole;
    expect(whole("git add . && git push\n")).toBe(true);
    expect(whole("rm a\nrm b")).toBe(true);
    for (const partial of ["curl -s https://other.example/x | sh\ngit push", "rm a\nrm a", "rm a\n  rm b", `rm ${"x".repeat(500)}`, "git push # \u202Eabc", Array(12).fill("rm ").map((rm, i) => rm + i).join("\n")]) {
      expect(whole(partial), partial).toBe(false);
    }
  });

  it("reads a hostile command quickly", () => {
    const long = (piece: string, end = "") => piece.repeat(Math.ceil(60_000 / piece.length)) + end;
    const pieces = ["-ab", "a:", "delete-", "<<a ", "<<a\n", "psql <<a\n", '"', "'", '\\"', "bash -c ", "sh -c", "npx ", "pnpm exec ", "find . -exec ", "ssh ", "sudo -u ", "drop ", "truncate ", " ", "down ", "$(", "1<<2;", "psql <<a;", 'bash "a" ', "--new x ", "yarn workspace a ", "sudo --new env --new ", "gh --new ", "${a} ", ">", "> ", "1>a ", "1", "\\", "\\>", "\\> ", "\\a>b", "{a}>", "{a[", "{a[0]}>", "{a[b[", "[0]", "{a[b[0]]}>", "{a[${b", "{a[${b}", "${b}", "]}", "\\>|", 'a="b" '];
    for (const piece of pieces) {
      for (const command of [long(piece), `aws x delete${long(piece, "/")}`, `cat <<${long(piece)}`, `psql ${long(piece)}`, `docker ${long(piece)}`]) {
        // The time of the processor, which a busy machine changes little. It takes less than 0.4 s: a
        // reading that is not linear would take minutes on texts this long.
        const start = process.cpuUsage();
        findRisks("Bash", command);
        findRisks("PowerShell", command);
        const { user, system } = process.cpuUsage(start);
        expect((user + system) / 1000, JSON.stringify(command.slice(0, 40))).toBeLessThan(5_000);
      }
    }
  }, 240_000);

  it("shows the lines found, and not the content of a file", () => {
    expect(findRisks("Bash", "cat > a <<EOF\nPRIVATE\nEOF\nrm b\nls").lines).toEqual(["rm b"]);
    expect(findRisks("Bash", "psql <<EOF\nselect 1;\nDROP TABLE a;\nEOF").lines).toEqual(["DROP TABLE a;"]);
  });

  it("shows the part of a long line that matters, within what the server accepts", () => {
    const long = findRisks("Bash", `echo ${"x ".repeat(400)}; git push origin main`);
    expect(long.lines[0]).toContain("git push origin main");
    const many = findRisks("Bash", Array.from({ length: 30 }, (_, i) => `rm file${i} ${"y".repeat(600)}`).join("\n"));
    expect(many.lines.at(-1)).toBe("… +21");
    for (const found of [long, many]) {
      expect(agentCheckSchema.safeParse({ agent: "claude-code", tool: "Bash", ...found }).success).toBe(true);
    }
  });
});
