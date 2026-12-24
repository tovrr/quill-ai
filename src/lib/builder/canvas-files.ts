// What the Canvas's "Copy" and "Save" give: the user's own content, never the artifact envelope.
// A whole project is saved as a ZIP by src/lib/export/client.ts.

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

export const setupScriptFile = (files: Record<string, string>): CanvasFile => ({
  name: "nirlo-nextjs-setup.ps1",
  mime: "text/x-powershell",
  text: createNextJsSetupScript(files),
});

function createNextJsSetupScript(files: Record<string, string>): string {
  const escaped = JSON.stringify(files, null, 2).replace(/<\//g, "<\\/");

  return [
    '$ErrorActionPreference = "Stop"',
    '$Target = if ($args.Length -gt 0) { $args[0] } else { "./nirlo-nextjs-app" }',
    "New-Item -ItemType Directory -Path $Target -Force | Out-Null",
    "$json = @'",
    escaped,
    "'@",
    "$files = $json | ConvertFrom-Json -AsHashtable",
    "foreach ($path in $files.Keys) {",
    "  $fullPath = Join-Path $Target $path",
    "  $dir = Split-Path $fullPath -Parent",
    "  if ($dir) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }",
    "  Set-Content -Path $fullPath -Value $files[$path] -Encoding UTF8",
    "}",
    'Write-Host "Next.js bundle files written to $Target"',
    "Push-Location $Target",
    "try {",
    "  npm install",
    "  npm run build",
    '  Write-Host "Bundle validated. Run: npm run dev"',
    "} finally {",
    "  Pop-Location",
    "}",
  ].join("\n");
}
