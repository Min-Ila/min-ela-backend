#requires -Version 5.1
param(
  [Parameter(Mandatory)]
  [ValidateSet('Setup', 'Start', 'Stop', 'Trust', 'Smoke', 'Provision')]
  [string] $Action,
  [switch] $Bootstrap,
  [switch] $FreshProfile,
  [ValidateRange(1024, 65535)]
  [int] $PostgresPort
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$profileName = if ($FreshProfile) { 'MinIla-FrontendLocal-Fresh' } else { 'MinIla-FrontendLocal-R0' }
$profileRoot = Join-Path $env:LOCALAPPDATA $profileName
$pgData = Join-Path $profileRoot 'postgres'
$redisData = Join-Path $profileRoot 'memurai'
$redisState = Join-Path $redisData 'process.json'
$certificate = Join-Path $profileRoot 'loopback.cer'
$pfx = Join-Path $profileRoot 'loopback.pfx'
$database = 'min_ela_frontend_local'
$pgPort = if ($PSBoundParameters.ContainsKey('PostgresPort')) { $PostgresPort }
  elseif ($FreshProfile) { 15433 } else { 15432 }
$redisPort = if ($FreshProfile) { 16380 } else { 16379 }
$httpsPort = if ($FreshProfile) { 3445 } else { 3443 }
$portalPort = if ($FreshProfile) { 3444 } else { $env:LOCAL_FRONTEND_PORTAL_PORT }
if ($pgPort -in @(5432, 6379, $redisPort, $httpsPort, $portalPort)) {
  throw 'Choose a dedicated PostgreSQL loopback port distinct from the portal, backend, and Redis.'
}
$pgCtl = (Get-Command pg_ctl.exe).Source
$pgBin = Split-Path $pgCtl
$memurai = Join-Path $env:ProgramFiles 'Memurai\memurai.exe'
$redisCli = Join-Path $env:ProgramFiles 'Memurai\memurai-cli.exe'

if ($Action -in @('Setup', 'Start', 'Provision') -and $env:NODE_ENV -and $env:NODE_ENV -ne 'development') {
  throw 'Run this profile from a development PowerShell session.'
}
if ([IO.Path]::GetFullPath($profileRoot).StartsWith("$repo\", [StringComparison]::OrdinalIgnoreCase)) {
  throw 'The local profile must be outside the repository.'
}

function Assert-FreePort([int] $Port) {
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
  $listener.ExclusiveAddressUse = $true
  try { $listener.Start() }
  catch { throw "Loopback port $Port is occupied. No existing service will be stopped." }
  finally { $listener.Stop() }
}

function Invoke-LocalTool([string] $File, [string[]] $ToolArgs, [string] $Step) {
  $ErrorActionPreference = 'Continue'
  $output = & $File @ToolArgs 2>&1
  if ($LASTEXITCODE -ne 0) { throw "$Step failed. Review the isolated profile logs." }
  return $output
}

function Get-Secret([string] $Name) {
  $file = Join-Path $profileRoot "$Name.dpapi"
  if (!(Test-Path -LiteralPath $file)) {
    if ($Action -ne 'Setup') { throw 'Run Windows Setup first.' }
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $secret = ConvertTo-SecureString ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
    ConvertFrom-SecureString $secret | Set-Content -LiteralPath $file -Encoding ASCII
  }
  ConvertTo-SecureString (Get-Content -LiteralPath $file -Raw).Trim()
}

function Initialize-Profile {
  if (!(Test-Path -LiteralPath $profileRoot)) {
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
      $sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'
    ))
    if ($PSVersionTable.PSEdition -eq 'Core') {
      [IO.FileSystemAclExtensions]::CreateDirectory($acl, $profileRoot) | Out-Null
    } else {
      [IO.Directory]::CreateDirectory($profileRoot, $acl) | Out-Null
    }
  }
}

function Assert-Profile {
  $item = Get-Item -LiteralPath $profileRoot
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw 'The local profile must not be a junction or symbolic link.'
  }
  $acl = Get-Acl -LiteralPath $profileRoot
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
  if (!$acl.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $sid) {
    throw 'The local profile must have a private current-user ACL.'
  }
}

function Start-Postgres {
  if (!(Test-Path -LiteralPath (Join-Path $pgData 'PG_VERSION'))) {
    if ($Action -ne 'Setup') { throw 'Run Windows Setup first.' }
    Assert-FreePort $pgPort
    $pwFile = Join-Path $profileRoot 'initdb-password.tmp'
    try {
      Set-Content -LiteralPath $pwFile -Value $env:DB_PASSWORD -Encoding ASCII
      Invoke-LocalTool (Join-Path $pgBin 'initdb.exe') @(
        '-D', $pgData, '-U', $database, '-A', 'scram-sha-256', "--pwfile=$pwFile",
        '--locale=C', '-E', 'UTF8'
      ) 'Isolated PostgreSQL initialization' | Out-Null
    } finally {
      if (Test-Path -LiteralPath $pwFile) { Remove-Item -LiteralPath $pwFile }
    }
  }
  if (!(Test-Path -LiteralPath (Join-Path $pgData 'postmaster.pid'))) {
    Assert-FreePort $pgPort
    & $pgCtl -D $pgData -l (Join-Path $profileRoot 'postgres.log') -o "-h 127.0.0.1 -p $pgPort" -w start
    if ($LASTEXITCODE) { throw 'Isolated PostgreSQL startup failed.' }
  }
  Assert-IsolatedPostgres
  $identity = "SELECT current_database() || ':' || current_user || ':' || inet_server_port()"
  $clientArgs = @('-X', '-w', '-h', '127.0.0.1', '-p', "$pgPort", '-U', $database)
  if ($Action -eq 'Setup') {
    $exists = Invoke-LocalTool (Join-Path $pgBin 'psql.exe') ($clientArgs + @(
      '-d', 'postgres', '-Atc', "SELECT 1 FROM pg_database WHERE datname='$database'"
    )) 'Isolated database lookup'
    if ($exists -ne '1') {
      Invoke-LocalTool (Join-Path $pgBin 'createdb.exe') @(
        '-w', '-h', '127.0.0.1', '-p', "$pgPort", '-U', $database, $database
      ) 'Isolated database creation' | Out-Null
    }
  }
  $actual = Invoke-LocalTool (Join-Path $pgBin 'psql.exe') (
    $clientArgs + @('-d', $database, '-Atc', $identity)
  ) 'Isolated PostgreSQL identity check'
  if ($actual -ne "${database}:${database}:$pgPort") { throw 'Unexpected PostgreSQL identity.' }
}

function Assert-IsolatedPostgres {
  $state = Get-Content -LiteralPath (Join-Path $pgData 'postmaster.pid')
  if ([IO.Path]::GetFullPath($state[1]) -ne $pgData -or $state[3] -ne "$pgPort" -or $state[5] -ne '127.0.0.1') {
    throw 'The profile PostgreSQL PID file does not describe the isolated listener.'
  }
  $process = Get-Process -Id ([int]$state[0]) -ErrorAction SilentlyContinue
  $socket = Get-NetTCPConnection -OwningProcess ([int]$state[0]) -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.LocalPort -eq $pgPort }
  if (!$process -or $process.Path -ne (Join-Path $pgBin 'postgres.exe') -or !$socket) {
    throw 'Cannot confirm ownership of the isolated PostgreSQL listener.'
  }
}

function Get-IsolatedMemurai {
  if (!(Test-Path -LiteralPath $redisState)) { return }
  $state = Get-Content -LiteralPath $redisState -Raw | ConvertFrom-Json
  $process = Get-Process -Id $state.processId -ErrorAction SilentlyContinue
  if ($process -and $process.Path -eq $memurai -and
      $process.StartTime.ToUniversalTime().Ticks.ToString() -eq $state.startTicks) {
    return $process
  }
}

function Start-Memurai {
  $process = Get-IsolatedMemurai
  if (!$process) {
    Assert-FreePort $redisPort
    New-Item -ItemType Directory -Path $redisData -Force | Out-Null
    @"
bind 127.0.0.1
protected-mode yes
port $redisPort
databases 16
dir .
save ""
appendonly no
"@ | Set-Content -LiteralPath (Join-Path $redisData 'frontend.conf') -Encoding ASCII
    $process = Start-Process -FilePath $memurai -ArgumentList 'frontend.conf' -WorkingDirectory $redisData `
      -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $redisData 'server.log') `
      -RedirectStandardError (Join-Path $redisData 'server-error.log')
    @{ processId = $process.Id; startTicks = $process.StartTime.ToUniversalTime().Ticks.ToString() } |
      ConvertTo-Json | Set-Content -LiteralPath $redisState -Encoding ASCII
  }
  $deadline = (Get-Date).AddSeconds(10)
  do {
    if ($process.HasExited) { throw 'Isolated Memurai exited. See its profile logs.' }
    $socket = Get-NetTCPConnection -OwningProcess $process.Id -State Listen -ErrorAction SilentlyContinue |
      Where-Object { $_.LocalAddress -eq '127.0.0.1' -and $_.LocalPort -eq $redisPort }
    if ($socket) {
      $pong = Invoke-LocalTool $redisCli @('-h', '127.0.0.1', '-p', "$redisPort", '-n', '15', 'PING') 'Isolated Memurai probe'
      if ($pong -eq 'PONG') { return }
    }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw 'Isolated Memurai did not become ready.'
}

function Initialize-Certificate {
  if ((Test-Path -LiteralPath $certificate) -and (Test-Path -LiteralPath $pfx)) {
    $public = [Security.Cryptography.X509Certificates.X509Certificate2]::new($certificate)
    try { if ($public.NotAfter -gt (Get-Date).AddDays(1)) { return } } finally { $public.Dispose() }
  }
  $issued = New-SelfSignedCertificate -Subject 'CN=Min-Ila Local Frontend' -CertStoreLocation 'Cert:\CurrentUser\My' `
    -KeyExportPolicy Exportable -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 `
    -Type SSLServerAuthentication -TextExtension '2.5.29.17={text}IPAddress=127.0.0.1' `
    -NotAfter (Get-Date).AddDays(30)
  try {
    Export-PfxCertificate -Cert $issued -FilePath $pfx -Password (Get-Secret 'tls') -Force | Out-Null
    Export-Certificate -Cert $issued -FilePath $certificate -Force | Out-Null
  } finally { Remove-Item -LiteralPath "Cert:\CurrentUser\My\$($issued.Thumbprint)" -DeleteKey }
}

if ($Action -eq 'Setup') { Initialize-Profile }
if (!(Test-Path -LiteralPath $profileRoot)) {
  if ($Action -eq 'Stop') { return }
  throw 'Run Windows Setup first.'
}
Assert-Profile

if ($Action -eq 'Stop') {
  Assert-FreePort $httpsPort
  $process = Get-IsolatedMemurai
  if ($process) { Stop-Process -InputObject $process }
  $pidFile = Join-Path $pgData 'postmaster.pid'
  if (Test-Path -LiteralPath $pidFile) {
    Assert-IsolatedPostgres
    Invoke-LocalTool $pgCtl @('-D', $pgData, '-m', 'fast', '-w', 'stop') 'Isolated PostgreSQL shutdown' | Out-Null
  }
  Write-Output 'Isolated frontend stores stopped.'
  return
}

if ($Action -eq 'Trust') {
  Import-Certificate -FilePath $certificate -CertStoreLocation 'Cert:\CurrentUser\Root' | Out-Null
  Write-Output 'The local loopback certificate is trusted for the current Windows user.'
  return
}

if ($Action -eq 'Smoke') {
  $smokeHostPort = if ($portalPort) { $portalPort } else { $httpsPort }
  & node (Join-Path $PSScriptRoot 'windows-smoke.mjs') $certificate $httpsPort $smokeHostPort
  if ($LASTEXITCODE) { throw 'Native HTTPS smoke test failed.' }
  return
}

if ($Action -eq 'Provision') {
  $staff = Join-Path $profileRoot 'staff'
  $enrollment = Join-Path $profileRoot 'admin-totp.dpapi'
  if (Test-Path -LiteralPath $enrollment) {
    throw 'This profile already has a saved Admin enrollment. Use the existing account or a separate profile.'
  }
  $password = Read-Host 'Choose a password for the local test administrator (12 to 128 characters)' -AsSecureString
  $portal = if ($portalPort) { $portalPort } else { $httpsPort }
  try {
    $encodedPassword = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(
      [Net.NetworkCredential]::new('', $password).Password
    ))
    $result = $encodedPassword |
      & node (Join-Path $PSScriptRoot 'staff-smoke.mjs') $certificate $staff $httpsPort $portal --provision
    $exitCode = $LASTEXITCODE
    if ($result -match '^otpauth://totp/') {
      $uri = ConvertTo-SecureString $result -AsPlainText -Force
      try {
        ConvertFrom-SecureString $uri | Set-Content -LiteralPath $enrollment -Encoding ASCII
      } finally {
        $uri.Dispose()
      }
    }
    if ($exitCode -ne 0 -or !(Test-Path -LiteralPath $enrollment)) {
      throw 'Admin provisioning did not finish. Check the private profile before attempting setup again.'
    }
    Write-Output 'Local Admin activated. Import the DPAPI-protected TOTP enrollment as described in the README.'
  } finally {
    $encodedPassword = $null
    $result = $null
    $password.Dispose()
  }
  return
}

$names = @('NODE_ENV', 'DB_HOST', 'DB_PORT', 'DB_USERNAME', 'DB_PASSWORD', 'DB_DATABASE', 'PGPASSWORD',
  'LOCAL_FRONTEND_DB_PASSWORD', 'LOCAL_FRONTEND_DB_PORT', 'LOCAL_FRONTEND_REDIS_PORT', 'LOCAL_FRONTEND_PORT',
  'LOCAL_FRONTEND_PORTAL_PORT', 'LOCAL_FRONTEND_TLS_CERT', 'LOCAL_FRONTEND_TLS_PFX', 'LOCAL_FRONTEND_TLS_PFX_PASSWORD',
  'LOCAL_FRONTEND_STAFF_STATE', 'LOCAL_FRONTEND_BOOTSTRAP')
$saved = @{}
foreach ($name in $names) { $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
Push-Location $repo
try {
  $env:NODE_ENV = 'development'
  $env:DB_HOST = '127.0.0.1'
  $env:DB_PORT = "$pgPort"
  $env:DB_USERNAME = $database
  $env:DB_DATABASE = $database
  $env:DB_PASSWORD = [Net.NetworkCredential]::new('', (Get-Secret 'postgres')).Password
  $env:PGPASSWORD = $env:DB_PASSWORD
  if ($Action -eq 'Start') { Assert-FreePort $httpsPort }
  Start-Postgres
  Start-Memurai

  if ($Action -eq 'Setup') {
    Initialize-Certificate
    $ErrorActionPreference = 'Continue'
    & npm.cmd run migration:run -- --transaction all *> (Join-Path $profileRoot 'migration.log')
    if ($LASTEXITCODE) { throw 'Isolated migrations failed. See the private migration.log.' }
    Write-Output 'Isolated PostgreSQL, Memurai, and HTTPS material are ready.'
  } else {
    $env:LOCAL_FRONTEND_DB_PASSWORD = $env:DB_PASSWORD
    $env:LOCAL_FRONTEND_DB_PORT = "$pgPort"
    $env:LOCAL_FRONTEND_REDIS_PORT = "$redisPort"
    $env:LOCAL_FRONTEND_PORT = "$httpsPort"
    if ($FreshProfile) { $env:LOCAL_FRONTEND_PORTAL_PORT = "$portalPort" }
    $env:LOCAL_FRONTEND_TLS_CERT = $certificate
    $env:LOCAL_FRONTEND_TLS_PFX = $pfx
    $env:LOCAL_FRONTEND_TLS_PFX_PASSWORD = [Net.NetworkCredential]::new('', (Get-Secret 'tls')).Password
    $env:LOCAL_FRONTEND_STAFF_STATE = Join-Path $profileRoot 'staff'
    $env:LOCAL_FRONTEND_BOOTSTRAP = if ($Bootstrap) { '1' } else { '0' }
    & node (Join-Path $PSScriptRoot 'main.mjs')
    if ($LASTEXITCODE) { throw 'Local frontend startup failed.' }
  }
} finally {
  Pop-Location
  foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
}
