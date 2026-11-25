# Run in a new PowerShell process from a built checkout, with Docker Desktop running.
[CmdletBinding()]
param([switch]$Coverage, [switch]$Benchmark, [string]$BaselineDist)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
Set-Location -LiteralPath $root
$name = 'markaz-mcp-test-' + [guid]::NewGuid().ToString('N').Substring(0,12)
$env:POSTGRES_PASSWORD = [guid]::NewGuid().ToString('N')
$env:POSTGRES_DB = 'markaz_mcp_demo'
function Check-Exit { if ($LASTEXITCODE -ne 0) { throw "Demo command failed with exit code $LASTEXITCODE" } }
docker run --detach --rm --name $name --publish '127.0.0.1::5432' --env POSTGRES_PASSWORD --env POSTGRES_DB postgres:17-alpine
Check-Exit
try {
  $port = ((docker port $name 5432/tcp) -split ':')[-1]
  Check-Exit
  for ($i=0; $i -lt 40; $i++) {
    docker exec $name pg_isready -U postgres -d markaz_mcp_demo | Out-Null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 1
  }
  $connection = [System.UriBuilder]::new('postgresql', '127.0.0.1', [int]$port, 'markaz_mcp_demo')
  $connection.UserName = 'postgres'
  $connection.Password = $env:POSTGRES_PASSWORD
  $env:DATABASE_URL = $connection.Uri.AbsoluteUri
  $env:MIGRATE_DATABASE_URL = $env:DATABASE_URL
  $env:DEMO_FIXTURE_URL = $env:DATABASE_URL
  node node_modules/prisma/build/index.js migrate deploy --schema packages/db/prisma/schema.prisma
  Check-Exit
  $env:SEED_ADMIN_EMAIL = 'qa@markaz.example.test'
  $env:SEED_ADMIN_PASSWORD = [guid]::NewGuid().ToString('N')
  $env:SEED_COMPANY_NAME = 'Markaz MCP Demo'
  node --require ./apps/api/test/mcp-demo-clock.cjs --experimental-strip-types packages/db/prisma/seed.ts
  Check-Exit
  $env:JWT_ACCESS_SECRET = [guid]::NewGuid().ToString('N')
  $appPassword = [guid]::NewGuid().ToString('N')
  $connection.UserName = 'erp_app'
  $connection.Password = $appPassword
  $env:DATABASE_URL = $connection.Uri.AbsoluteUri
  node packages/db/scripts/sync-app-role-password.mjs
  Check-Exit
  $options = @('--operations')
  if ($Coverage) { $options += '--coverage' }
  node --require ./apps/api/test/mcp-demo-clock.cjs apps/api/test/mcp-finance-demo.cjs @options
  Check-Exit
  if ($Benchmark) {
    if (-not $env:MARKAZ_LOCAL_MODEL) { throw "Choose the installed loopback model with MARKAZ_LOCAL_MODEL." }
    if ($BaselineDist) {
      $env:MARKAZ_DEMO_SERVER_DIST = (Resolve-Path -LiteralPath $BaselineDist).Path
      $savedModes = $env:MARKAZ_BENCH_MODES
      try {
        $env:MARKAZ_BENCH_MODES = 'loaded'
        node --require ./apps/api/test/mcp-demo-clock.cjs apps/api/test/mcp-finance-demo.cjs --benchmark-only
        Check-Exit
      } finally {
        $env:MARKAZ_DEMO_SERVER_DIST = $null
        $env:MARKAZ_BENCH_MODES = $savedModes
      }
    }
    node --require ./apps/api/test/mcp-demo-clock.cjs apps/api/test/mcp-finance-demo.cjs --benchmark-only
    Check-Exit
    node apps/api/test/summarize-mcp-benchmark.cjs
    Check-Exit
  }
} finally {
  # This container was created above, uniquely named and configured to remove its disposable data.
  docker stop $name | Out-Null
}
