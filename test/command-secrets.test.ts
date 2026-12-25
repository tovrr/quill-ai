import { describe, expect, it } from "vitest";
import { maskArgs } from "@/lib/agent/action-log";
import { MAX_COMMAND_LENGTH } from "@/lib/agent/command-secrets";

const stored = (command: string) => (maskArgs({ command }) as { command: string }).command;

// "Hunter" stands for the secret in every command: a made-up value, short on purpose, so that only
// its place in the command gives it away.
const SECRETS = [
  "mysql -u root -pHunter shop",
  "mysql -uroot -p'Hunter x;y' shop",
  "sudo /usr/bin/mysqldump -pHunter shop",
  "docker exec db mysql -e 'select 1|2' -pHunter",
  'bash -c "mysql -pHunter shop"',
  "mariadb-dump -pHunter shop",
  "mysql --password=Hunter",
  "sshpass -p Hunter ssh ana@host",
  "sshpass -pHunter ssh ana@host",
  "sshpass -p 'Hunter",
  "docker login -u ana -p Hunter ghcr.io",
  "docker login ghcr.io -u ana --password Hunter",
  "helm registry login acme.com -u ana -p Hunter",
  "az login --service-principal -u app -p Hunter",
  "redis-cli -h cache -a Hunter ping",
  "redis-cli -aHunter ping",
  "redis-cli --pass Hunter ping",
  "REDISCLI_AUTH=Hunter redis-cli ping",
  "mongosh -u ana -p Hunter",
  "export DB_PASS=Hunter",
  "export DB_PASS='Hunter x'",
  "DB_PW=Hunter npm start",
  "PGPASS=Hunter psql",
  "PGPASSWORD=Hunter psql -U ana",
  "MYSQL_PWD=Hunter mysql",
  "GH_PAT=Hunter gh repo list",
  "ENCRYPTION_KEY=Hunter npm start",
  "docker run -e DB_PASS=Hunter app",
  'docker run -e "DB_PASS=Hunter x" app',
  '$env:DB_PASS = "Hunter"',
  "setx DB_PASS Hunter",
  "set -x DB_PASS Hunter",
  "DB_PASS=$(echo Hunter) npm start",
  "curl -H 'Authorization: token Hunter' https://acme.com",
  'curl -H "Authorization: Token token=\\"Hunter\\"" https://acme.com',
  `curl -H 'Authorization: Digest "Hunter"' https://acme.com`,
  "curl -H Authorization:Hunter https://acme.com",
  "curl -H Authorization:\\ token\\ Hunter https://acme.com",
  'curl -H "PRIVATE-TOKEN: Hunter" https://acme.com',
  "curl -H 'X-Auth: Hunter' https://acme.com",
  `curl -d '{"pass":"Hunter"}' https://acme.com`,
  `curl -d "{\\"password\\":\\"Hunter\\"}" https://acme.com`,
  "curl -b session=Hunter https://acme.com",
  "curl -u ana:Hunter https://acme.com",
  "http -a ana:Hunter acme.com",
  "wget --http-password=Hunter https://acme.com",
  "unzip -P Hunter a.zip",
  "7z x -pHunter a.7z",
  "ldapsearch -D cn=ana -w Hunter",
  "smbclient //host/share -U ana%Hunter",
  "lftp -u ana,Hunter host",
  "openssl enc -aes-256-cbc -k Hunter -in a",
  "openssl rsa -passin pass:Hunter -in a.pem",
  "keytool -list -storepass Hunter",
  "plink -pw Hunter ana@host",
  "gpg --batch --passphrase Hunter -d a.gpg",
  "aws configure set aws_secret_access_key Hunter",
  "npm config set //registry.npmjs.org/:_authToken Hunter",
  "kubectl create secret generic db --from-literal=user-name=Hunter",
  "gh secret set DEPLOY -b Hunter",
  "htpasswd -b users ana Hunter",
  "rabbitmqctl add_user ana Hunter",
  "vault login Hunter",
  "echo Hunter | docker login -u ana --password-stdin",
  "echo 'Hunter' | sudo -S apt update",
  "echo ana:Hunter | chpasswd",
  "sudo -S apt update <<< Hunter",
];

const ORDINARY = [
  "npm run build",
  "npx vitest run --pass-with-no-tests",
  "git log --author ana",
  "git push -u origin main:main",
  "git commit -m 'fix: login page'",
  "mkdir -p src/lib && cp -p a b",
  "mysql -u root -p shop",
  "mysql -P 3306 -h db shop",
  "docker login ghcr.io",
  "docker login -u ana --password-stdin ghcr.io",
  "docker run -p 8080:80 --user 1000:1000 nginx",
  "docker compose up -d",
  "redis-cli -h cache ping",
  "ssh -p 22 host",
  "sort --key=2 a.txt",
  "curl --key client.pem https://acme.com",
  "NODE_ENV=production npm start",
  "COMPASS=1 BYPASS=2 PASSED=3 AUTHOR=ana npm start",
  "cli --max-tokens 100",
  "tar -czf a.tgz src",
  "date -u +%H:%M",
  "echo hello | tee a.txt",
  'grep -rn "password" src',
  "ls -la | grep key",
  "psql -h db -U ana -d shop",
];

describe("the secrets of a command", () => {
  it.each(SECRETS.map((command) => [command]))("hides the one of: %s", (command) => {
    expect(stored(command)).not.toContain("Hunter");
    expect(stored(command)).toContain("[");
  });

  it.each(ORDINARY.map((command) => [command]))("leaves as it is: %s", (command) => {
    expect(stored(command)).toBe(command);
  });

  it("keeps the rest of the command readable", () => {
    expect(stored("mysql -u root -pHunter shop")).toBe("mysql -u root -p[redacted] shop");
    expect(stored("export DB_PASS=Hunter && npm start")).toBe("export DB_PASS=[redacted] && npm start");
    expect(stored("docker login -u ana -p Hunter ghcr.io")).toBe("docker login -u ana -p [redacted] ghcr.io");
  });

  it("stays fast on hostile input", () => {
    const start = performance.now();
    for (const piece of ["mysql ", "login -", 'mysql "', "a=", "set a ", "echo |", "' \"", "\\", "$(", " --a", "authorization:", "-u"]) {
      stored(piece.repeat(MAX_COMMAND_LENGTH));
    }
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
