<#
.SYNOPSIS
  Starts the ClaimPilot compose stack on Windows (PowerShell 5.1 or 7). No bash or openssl needed.
.DESCRIPTION
  Secrets are generated on first use and kept outside the repo in %USERPROFILE%\.config\claimpilot\compose.env.
  Reruns reuse them; a secret added by a newer version is appended and existing values are never changed.
  Extra arguments go to `docker compose up`, e.g.  .\scripts\up.ps1 --build
  Add Prometheus and Grafana with:  $env:COMPOSE_PROFILES = 'observability'; .\scripts\up.ps1
#>
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$envFile = if ($env:CLAIMPILOT_ENV_FILE) { $env:CLAIMPILOT_ENV_FILE } else { Join-Path $HOME '.config\claimpilot\compose.env' }
New-Item -ItemType Directory -Force (Split-Path $envFile) | Out-Null
if (-not (Test-Path $envFile)) { New-Item -ItemType File $envFile | Out-Null }

function New-RandomBytes([int]$n) {
  $b = New-Object byte[] $n
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($b); $rng.Dispose()
  return ,$b
}
function Hex([int]$n) { -join ((New-RandomBytes $n) | ForEach-Object { $_.ToString('x2') }) }

$existing = Get-Content $envFile -ErrorAction SilentlyContinue
function Ensure([string]$name, [scriptblock]$make) {
  if (-not ($existing | Where-Object { $_ -like "$name=*" })) {
    Add-Content -Path $envFile -Value "$name=$(& $make)" -Encoding ascii
    Write-Host "added $name to $envFile"
  }
}
Ensure 'CLAIMPILOT_DB_PASSWORD'      { Hex 24 }
Ensure 'CLAIMPILOT_S3_ACCESS_KEY'    { 'cp' + (Hex 8) }
Ensure 'CLAIMPILOT_S3_SECRET_KEY'    { Hex 24 }
Ensure 'CLAIMPILOT_PARTY_HMAC_KEY'   { Hex 32 }
Ensure 'CLAIMPILOT_DATA_KEY'         { [Convert]::ToBase64String((New-RandomBytes 32)) }  # losing it loses that data
Ensure 'CLAIMPILOT_REDIS_PASSWORD'   { Hex 24 }
Ensure 'CLAIMPILOT_GRAFANA_PASSWORD' { Hex 12 }
Ensure 'CLAIMPILOT_AI_KEY'           { Hex 24 }

# Windows PowerShell 5.1 turns anything a native command writes to stderr (docker's progress output) into an
# error under 'Stop', so strict mode ends here; the exit code is what decides success.
$ErrorActionPreference = 'Continue'
$wait = if ($env:WAIT) { $env:WAIT } else { '300' }
docker compose --env-file $envFile up -d --wait --wait-timeout $wait @args
exit $LASTEXITCODE
