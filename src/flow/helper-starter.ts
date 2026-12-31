const NODE_VERSION = "22.22.1";
const NODE_ZIP = `node-v${NODE_VERSION}-win-x64.zip`;
const NODE_SHA256 = "877cb93829e14fffbbc7903e7d8037336c9a79f3ea43c5d0b8c2379b79da56de";

export function helperStarterScript(site: string): string {
  const origin = site.replace(/\/+$/, "");
  if (!/^https?:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(origin)) {
    throw new Error("The helper starter needs a plain site origin.");
  }
  return `
$ErrorActionPreference = "Stop"
$Site = "${origin}"
$Root = Join-Path $env:LOCALAPPDATA "Vicend\\flow-helper"
$Pack = Join-Path $Root "pack"
$NodeDir = Join-Path $Root "node"
$Health = "http://127.0.0.1:17321/health"

function Test-Helper {
  try {
    $response = Invoke-WebRequest -Uri $Health -UseBasicParsing -TimeoutSec 2
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

$browser = @(
  (Join-Path \${env:ProgramFiles(x86)} "Microsoft\\Edge\\Application\\msedge.exe"),
  (Join-Path $env:ProgramFiles "Microsoft\\Edge\\Application\\msedge.exe"),
  (Join-Path $env:LOCALAPPDATA "Microsoft\\Edge\\Application\\msedge.exe"),
  (Join-Path \${env:ProgramFiles(x86)} "Google\\Chrome\\Application\\chrome.exe"),
  (Join-Path $env:ProgramFiles "Google\\Chrome\\Application\\chrome.exe"),
  (Join-Path $env:LOCALAPPDATA "Google\\Chrome\\Application\\chrome.exe")
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $browser) { throw "Microsoft Edge or Google Chrome was not found on this PC." }

New-Item -ItemType Directory -Force -Path $Root | Out-Null

function Get-HelperNode {
  $command = Get-Command node -ErrorAction SilentlyContinue
  if ($command) {
    $version = & $command.Source -p "process.versions.node"
    if ($version -and [int]($version.Split(".")[0]) -ge 20) { return $command.Source }
  }
  $portable = Join-Path $NodeDir "node.exe"
  if (Test-Path $portable) { return $portable }
  $zip = Join-Path $Root "${NODE_ZIP}"
  Invoke-WebRequest -Uri "https://nodejs.org/dist/v${NODE_VERSION}/${NODE_ZIP}" -OutFile $zip
  $hash = (Get-FileHash -Path $zip -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($hash -ne "${NODE_SHA256}") { throw "The Node download did not match its checksum." }
  $extract = Join-Path $Root "node-extract"
  if (Test-Path $extract) { Remove-Item $extract -Recurse -Force }
  Expand-Archive -Path $zip -DestinationPath $extract -Force
  $inner = Get-ChildItem $extract | Select-Object -First 1
  New-Item -ItemType Directory -Force -Path $NodeDir | Out-Null
  Copy-Item (Join-Path $inner.FullName "node.exe") $portable -Force
  return $portable
}

$node = Get-HelperNode
$archive = Join-Path $Root "pack.tgz"
$Next = Join-Path $Root "pack-next"
Invoke-WebRequest -Uri "$Site/api/studio/flow-helper/pack" -OutFile $archive
if (Test-Path $Next) { Remove-Item $Next -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Next | Out-Null
& tar -xzf $archive -C $Next
if ($LASTEXITCODE -ne 0) { throw "The Flow helper pack could not be opened." }
$owner = (Get-NetTCPConnection -LocalPort 17321 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess
if ($owner) {
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$owner"
  if (-not $proc -or $proc.CommandLine -notmatch "helper\.mjs") { throw "Port 17321 is used by another program." }
  Stop-Process -Id $owner -Force
}
if (Test-Path $Pack) { Remove-Item $Pack -Recurse -Force }
Move-Item $Next $Pack
$env:FLOW_PROFILE_ROOT = Join-Path $env:USERPROFILE ".vicend-flow"
Start-Process -FilePath $node -ArgumentList "helper.mjs" -WorkingDirectory $Pack
$deadline = (Get-Date).AddSeconds(25)
while ((Get-Date) -lt $deadline) {
  if (Test-Helper) {
    Write-Host "Flow helper is running. Return to Connect Google Flow and press Sign in."
    exit 0
  }
  Start-Sleep -Milliseconds 400
}
throw "The Flow helper did not start."
`.trim();
}

export function helperStarterCmd(site: string): string {
  const encoded = Buffer.from(helperStarterScript(site), "utf8").toString("base64");
  return [
    "@echo off",
    "powershell -NoProfile -ExecutionPolicy Bypass -Command \"$p = Join-Path $env:TEMP 'vicend-flow-helper-start.ps1'; [IO.File]::WriteAllBytes($p, [Convert]::FromBase64String('" +
      encoded +
      "')); & $p; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }\"",
    "if errorlevel 1 pause",
    "if not errorlevel 1 pause",
    "",
  ].join("\r\n");
}

export function publicOrigin(request: Request): string {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol.replace(":", "");
  if (host) return `${proto}://${host}`;
  return new URL(request.url).origin;
}
