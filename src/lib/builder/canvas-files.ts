// What the Canvas's "Copy" and "Save" give: the user's own content, never the artifact envelope.
// A whole project is saved as a ZIP by src/lib/export/client.ts.

import { withProjectPaths } from "@/lib/builder/project-paths";

export interface CanvasFile {
  name: string;
  mime: string;
  text: string;
}

/** A project as one text, each file under its path. */
export function projectText(files: Record<string, string>): string {
  return Object.entries(files)
    .map(([path, code]) => `// ${path}\n${code}`)
    .join("\n\n");
}

export const documentFile = (markdown: string): CanvasFile => ({
  name: "nirlo-document.md",
  mime: "text/markdown",
  text: markdown,
});

export const pageFile = (html: string): CanvasFile => ({ name: "nirlo-page.html", mime: "text/html", text: html });

export const setupScript = (text: string): CanvasFile => ({ name: "nirlo-nextjs-setup.ps1", mime: "text/x-powershell", text });

/** Made on the server, by /api/export/zip. */
export const setupScriptFile = (files: Record<string, string>): CanvasFile => setupScript(createNextJsSetupScript(files));

function createNextJsSetupScript(files: Record<string, string>): string {
  // Plain ASCII without a single quote, so that accents, quotes and emoji come back as written
  // whatever encoding PowerShell expects.
  const list = Object.entries(withProjectPaths(files)).map(([path, text]) => ({ path, text }));
  const escaped = JSON.stringify(list, null, 2).replace(
    /[^\n\x20-\x7e]|'/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

  // Only commands of Windows PowerShell 5.1, the version that comes with Windows. The files are
  // written by .NET: Set-Content of 5.1 puts a mark at the start of a UTF-8 file.
  return [
    '$ErrorActionPreference = "Stop"',
    '$Target = if ($args.Length -gt 0) { $args[0] } else { "./nirlo-nextjs-app" }',
    "New-Item -ItemType Directory -Path $Target -Force | Out-Null",
    "$json = @'",
    escaped,
    "'@",
    "$files = $json | ConvertFrom-Json",
    "$root = (Resolve-Path -LiteralPath $Target).ProviderPath",
    "foreach ($file in $files) {",
    "  $fullPath = [System.IO.Path]::Combine($root, $file.path)",
    "  [System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($fullPath)) | Out-Null",
    "  [System.IO.File]::WriteAllText($fullPath, $file.text)",
    "}",
    'Write-Host "Next.js bundle files written to $Target"',
    "Push-Location -LiteralPath $Target",
    "try {",
    // A program that fails does not stop PowerShell. npm has said why, and the files stay in place.
    "  npm install",
    "  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }",
    "  npm run build",
    "  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }",
    '  Write-Host "Bundle validated. Run: npm run dev"',
    "} finally {",
    "  Pop-Location",
    "}",
  ].join("\n");
}
