import { describe, expect, it } from "vitest";
import { maskArgs } from "@/lib/agent/action-log";
import { MAX_COMMAND_LENGTH, maskQuotedText } from "@/lib/agent/command-secrets";
import { MAX_SCAN_LENGTH, redactErrorMessage } from "@/lib/observability/error-reporting";

const stored = (command: string) => (maskArgs({ command }) as { command: string }).command;

/** The words of one rule, each repeated: the slowest input for a pattern that chains several words. */
const MIXED = [
  ["gh ", " secret", " set"],
  ["gh ", " --repo a", " secret", " -b"],
  ["ssh ", "-o x ", "login ", "-p "],
  ["net user ", "/add ", "a "],
  ["npm ", "--a b ", "config ", "set ", "a "],
  ["gh ", "--a \"b\" ", "secret "],
  ["connect to ", "identified "],
  ["docker ", "-v a ", "run ", "-e b ", "-u a:b "],
  ["alter user ", "identified ", "by "],
  ["password for ", "a ", "= "],
].map((words) => words.map((word) => word.repeat(Math.ceil(MAX_SCAN_LENGTH / words.length / word.length))).join(""));

// "Hunter" stands for the secret in every command: a made-up value, short on purpose, so that only
// its place in the command gives it away.
const SECRETS = [
  "curl -H Cookie: a=b; c=Hunter x",
  "cat > a <<EOF\nCookie: a=b; c=Hunter\nEOF",
  `ssh h "curl -H \\"Authorization: token Hunter\\" x"`,
  `curl -H "Cookie: a=Hunter; b=Hunter" x`,
  `curl -H 'Cookie: a='"Hunter" x`,
  "curl -H Cookie:\\ a=Hunter x",
  `curl -H "Cookie: a='b' Hunter" x`,
  `bash -c "curl -H 'Cookie: a=b; c=Hunter' x"`,
  `bash -c "curl -H 'Cookie: 'a=b' Hunter' x"`,
  `curl -H "Cookie: a=b" -d "Hunter`,
  "curl <<EOF\nCookie: a=b | Hunter\nEOF",
  `git commit -m "it's Text: don't Hunter"`,
  `psql -c "ALTER USER ana PASSWORD 'Hunter'"`,
  `psql -c "ALTER USER ana WITH ENCRYPTED PASSWORD 'Hunter x'; SELECT 1"`,
  `psql -c "ALTER ROLE ana PASSWORD E'it''s Hunter'"`,
  "psql -c 'ALTER USER ana PASSWORD $$Hunter$$'",
  "psql -c 'ALTER USER ana PASSWORD '\\''Hunter x'\\'''",
  `echo "ALTER USER ana PASSWORD 'Hunter'" | psql`,
  `mysql -e "CREATE USER 'ana'@'%' IDENTIFIED BY 'Hunter'"`,
  `mysql -e 'CREATE USER ana IDENTIFIED BY "Hunter x"'`,
  `mysql -e "CREATE USER ana IDENTIFIED BY \\"Hunter x\\""`,
  `mysql -e "ALTER USER ana IDENTIFIED WITH mysql_native_password BY 'Hunter'"`,
  `mysql -e "SET PASSWORD FOR 'ana'@'%' = 'Hunter'"`,
  `mysql -e "SET PASSWORD = PASSWORD('Hunter')"`,
  `mysql -e "SET PASSWORD = 'Hunter'"`,
  `sqlcmd -Q "ALTER LOGIN ana WITH PASSWORD = N'Hunter x'"`,
  `sqlplus / @a "ALTER USER ana IDENTIFIED BY Hunter"`,
  `psql -c "ALTER USER ana PASSWORD 'Hunter`,
  "net user ana Hunter",
  "net user ana Hunter /add",
  "net user /add ana Hunter",
  "net use \\\\host\\share /user:ana Hunter",
  "echo Hunter | tee /run/secrets/db_password",
  "echo Hunter | sudo tee secrets.txt",
  'net.exe user "ana b" Hunter',
  "net use Z: \\\\host\\share Hunter /user:ana",
  "cmdkey /add:host /user:ana /pass:Hunter",
  "snowsql -a acc -u ana -p Hunter",
  'bash -c "deploy -u ana:Hunter" && ls',
  "bash -c 'mysql -pHunter' && ls",
  "bash -c 'deploy --user='ana:Hunter x''",
  "deploy -u ana:\\$Hunter",
  'deploy -u ana:"Hunter"',
  "curl -H Authorization: Basic Hunter",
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
  "ssh host docker login -u ana -p Hunter",
  'ssh host "docker login -u ana -p Hunter ghcr.io"',
  "ssh -t -p 22 ana@host docker login -p Hunter",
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
  "curl -sSu ana:Hunter https://acme.com",
  "curl 'https://acme.com/?a=1&b=2' -u ana:Hunter",
  "curl -u 1000:Hunter https://acme.com",
  "curl -sb session=Hunter https://acme.com",
  "curl -sSb session=Hunter https://acme.com",
  "curl -sSfb 'session=Hunter; x=y' https://acme.com",
  "deploy -u ana:Hunter app",
  "deploy --user=ana:Hunter app",
  "deploy -u ana:/Hunter app",
  "deploy -uana:Hunter app",
  "deploy -u=ana:Hunter app",
  "http -uana:x&Hunter acme.com",
  "docker run -u ana:Hunter app",
  "curl.exe -u ana:Hunter x",
  'curl "a|b" -u ana:Hunter',
  'curl "a;b" -sSu ana:Hunter',
  "docker exec app deploy -u ana:Hunter",
  "docker exec -it -e A=1 app deploy --user ana:Hunter",
  "docker run --rm app -u ana:Hunter",
  "docker compose exec app deploy -u ana:Hunter",
  "kubectl exec pod -- deploy -u ana:Hunter",
  "rsync -a /src /dst && deploy -u ana:/Hunter",
  "http -a ana:Hunter acme.com",
  "wget --http-password=Hunter https://acme.com",
  "unzip -P Hunter a.zip",
  "unzip -oP Hunter a.zip",
  "7z x -pHunter a.7z",
  "ldapsearch -D cn=ana -w Hunter",
  "ldapsearch -xw Hunter -D cn=ana",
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
  "gh secret set DEPLOY --body Hunter",
  "gh secret set DEPLOY --body=Hunter",
  "gh secret set DEPLOY --body 'Hunter x' --repo a/b",
  "gh -R a/b secret set DEPLOY --body Hunter",
  "gh secret --repo a/b set DEPLOY --body Hunter",
  "gh secret --env prod set DEPLOY -b Hunter",
  'gh secret --env "my prod" set DEPLOY --body Hunter',
  "npm set //registry.npmjs.org/:_authToken Hunter",
  "npm set _authToken Hunter",
  "npm config --global set //r/:_authToken Hunter",
  "deploy --google-map-key Hunter",
  "deploy --group-key Hunter",
  'sqlplus / @a "CREATE DATABASE LINK l CONNECT TO ana IDENTIFIED BY Hunter"',
  'sqlplus / @a "SET ROLE dba IDENTIFIED BY Hunter"',
  "echo Hunter | gh secret set DEPLOY",
  "echo Hunter | gh secret --repo a/b set DEPLOY",
  "echo Hunter | firebase functions:secrets:set KEY",
  "echo Hunter | npx wrangler secret bulk",
  "echo Hunter | doppler secrets upload",
  "echo Hunter | vault kv put secret/foo pw=-",
  "echo Hunter | (cd x && gh secret set DEPLOY)",
  "echo Hunter | bash -c 'cd x; gh secret set DEPLOY'",
  "echo Hunter |& gh secret set DEPLOY",
  "echo Hunter | grep secret | gh secret set DEPLOY",
  "echo 'Hunter; x | y' | gh secret set DEPLOY",
  "echo Hunter 2>&1 | gh secret set DEPLOY",
  "echo Hunter | wrangler secret put DEPLOY",
  "echo Hunter | kubectl create secret generic db --from-file=pw=/dev/stdin",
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
  'date -u "+%H:%M"',
  "date -u '+%H:%M'",
  "docker-compose run -u 1000:1000 app",
  "docker run -u www:www app",
  "docker run -it --rm -p 8080:80 --name web -e A=1 -u www:www app",
  "docker compose -f a.yml run --user www:www app",
  "kubectl exec -u 1000:1000 x",
  "chroot --user 1000:1000 /srv ls",
  "mvn -Dsource=http://localhost:8080 test",
  "rsync -avu host:/src /dst",
  "rsync -u host:/src /dst",
  "ssh ana@login -p 22 ls",
  "ssh login -p 22 ls",
  "ssh -i a.pem login -p 22 ls",
  "echo hello | sudo grep secret a.txt",
  "echo hello | git grep secret",
  "echo hello | sed s/secret/x/",
  "echo hello | awk /secret/",
  "cli -usage: foo",
  'bash -c "docker run -u 1000:1000" && npm test',
  "net user",
  "net user ana > a.txt",
  "deploy --cache-key v1",
  "net user ana",
  "net user ana /delete",
  "net user ana *",
  "msbuild /p:Configuration=Release",
  `grep -rn "IDENTIFIED BY" src`,
  `git commit -m "Reset the password" -m 'and more'`,
  `psql -c "SELECT password FROM users WHERE name = 'ana'"`,
  "echo can't && deploy --user x",
  "echo hello || gh secret list",
  "echo building && npm run deploy --prod | grep secret",
  "echo building; npm run deploy | grep secrets",
  "echo hello | grep secret",
  "curl -sSfL https://acme.com",
  "gh pr create --body text",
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
    expect(stored('bash -c "deploy -u ana:Hunter" && npm test')).toBe('bash -c "deploy -u [redacted]" && npm test');
    expect(stored(`psql -c "ALTER USER ana PASSWORD 'Hunter'" && ls`)).toBe('psql -c "ALTER USER ana PASSWORD [redacted]" && ls');
  });

  it("stays fast on hostile input", () => {
    const start = performance.now();
    for (const piece of ["mysql ", "login -", 'mysql "', "a=", "set a ", "echo |", "' \"", "\\", "$(", "curl ", "curl -u ", "docker run -u a:b ", "ssh -p login -p ", "ssh -", "echo a | ", " --a", "authorization:", "-u", ...MIXED]) {
      stored(piece.repeat(MAX_COMMAND_LENGTH));
    }
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("reads a long quoted text once", () => {
    // Wide limit for a busy machine: reading it again at each name took several seconds.
    const long = (piece: string) => piece.repeat(Math.ceil(200_000 / piece.length));
    for (const text of [long("Cookie: a=b; "), long("\"'Cookie: a' "), long(" 'Cookie: a"), `bash -c "${long("'Cookie: a' ")}"`, `bash -c "${long("Cookie: ")}"`]) {
      const start = performance.now();
      maskQuotedText(text);
      expect(performance.now() - start).toBeLessThan(1500);
    }
  });
});

describe("an error message that quotes a command", () => {
  it.each(ORDINARY.map((command) => [command]))("keeps: %s", (command) => {
    expect(redactErrorMessage(`Command failed: ${command}`)).toBe(`Command failed: ${command}`);
  });

  it.each(SECRETS.map((command) => [command]))("hides the secret of: %s", (command) => {
    expect(redactErrorMessage(`Command failed: ${command}`)).not.toContain("Hunter");
  });

  it("keeps what follows the command", () => {
    const end = "exited with code 127: not found";
    expect(redactErrorMessage(`Command failed: bash -c "deploy -u ana:Hunter" ${end}`)).toBe(
      `Command failed: bash -c "deploy -u [redacted]" ${end}`,
    );
    expect(redactErrorMessage(`Command failed: bash -c "docker run -u 1000:1000" ${end}`)).toBe(
      `Command failed: bash -c "docker run -u 1000:1000" ${end}`,
    );
  });

  it.each([
    "duplicate key value violates unique constraint: users_pkey",
    "missing key: name",
    "CACHE_KEY=v1 sort_key=name partition_key=eu foreign_key=users_id",
    "Row identified by id 5 not found",
    "tests: pass=12, fail=3",
    "set api_key failed: timeout",
    "Failed to set password hash",
    "The password can't be empty: try again",
    "Can't read the token file 'a.txt'",
    "3 tests pass: 2 fail: 1",
  ])("keeps the prose: %s", (message) => {
    expect(redactErrorMessage(message)).toBe(message);
  });

  it("stays fast on hostile input", () => {
    const start = performance.now();
    for (const piece of ["curl ", "curl -u ", "curl -", "curl -u a:b ", "docker run -u a:b ", "docker run -e ", "docker -", " -u a:b", "rsync -u a:/ ", "password '", "net user a ", "\"", "'", "$(", ...MIXED]) redactErrorMessage(piece.repeat(MAX_SCAN_LENGTH));
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
