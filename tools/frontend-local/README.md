# Local frontend integration

The launcher mounts Staff Auth, MFA, sessions, and onboarding with the existing R0 composition. A private local Staff fixture profile opens R0–R9 and Admin Pricing. R10 and emergency recovery stay closed. The usual Staff session, current MFA, Admin role, and exact grants still apply. The shared Swagger Pricing metadata describes the default closed policy; the local fixture overrides admission only.

Opening a gate does not supply missing providers. Live file publication, external invitation delivery, and provider-side lifecycle completion are outside this fixture. The bootstrap command runs only the existing provider worker batch needed to provision the disposable Admin; there is no background dispatch.

## Windows native

Use Node 24, Windows PowerShell 5.1 or PowerShell 7 on Windows, the installed PostgreSQL 18 binaries (`pg_ctl.exe` in PATH), and the installed Memurai binaries in `C:\Program Files\Memurai`. Docker, WSL, OpenSSL, and new Windows services are unnecessary. Run from the repository root.

```powershell
npm ci
npm run build
.\tools\frontend-local\windows.ps1 -Action Setup
.\tools\frontend-local\windows.ps1 -Action Trust
.\tools\frontend-local\windows.ps1 -Action Start -Bootstrap
```

`Setup` creates or reuses a current-user-only profile at `%LOCALAPPDATA%\MinIla-FrontendLocal-R0`, starts separate PostgreSQL and Memurai processes on `127.0.0.1:15432` and `127.0.0.1:16379`, and applies pending migrations only to the named frontend database. On both PowerShell editions the profile is created with its restricted ACL in place and validated before writing credentials. The profile stores DPAPI-protected passwords and a password-protected TLS PFX. `Trust` imports only its public certificate into the current user's Windows trusted root store. Run it again after `Setup` renews an expiring certificate. `Start` can restart the two isolated stores after shutdown. The existing PostgreSQL and Memurai services stay in place.

Open `https://127.0.0.1:3443`. In a second PowerShell terminal, run:

```powershell
.\tools\frontend-local\windows.ps1 -Action Smoke
```

The smoke command trusts only the profile's public certificate for these requests and still verifies the HTTPS host. It prints status codes without cookies or response bodies. To shut down, press Ctrl+C in the launcher terminal, then run:

```powershell
.\tools\frontend-local\windows.ps1 -Action Stop
```

The native scripts refuse to take over occupied ports and retain the isolated database and certificate between starts. If your PowerShell execution policy blocks local scripts, follow your organization's approved policy for running this reviewed script.

### Disposable Admin and frontend

For automated first-time activation on Windows, start a new isolated profile with `-Action Start -Bootstrap`, then run `-Action Provision` in a second terminal. Include `-FreshProfile` on both commands if using the alternate profile. For the default profile with a separate portal, set the same `LOCAL_FRONTEND_PORTAL_PORT` in both terminals. Choose the password at the masked prompt and keep it in your local password manager. Provision uses the regular onboarding endpoints, including contact proofs and TOTP confirmation. It stores the TOTP enrollment URI in the profile root as `admin-totp.dpapi`. An existing enrollment file causes Provision to stop. If activation fails after enrollment, keep the protected file and check the profile before retrying.

To import the TOTP enrollment, use the same Windows account that ran Provision. Open a private terminal without transcription, substitute the profile name if needed, and import the URI into your local authenticator. The last line intentionally reveals the URI in that terminal. Close it after import and keep the URI out of logs, chat, source control, and frontend configuration.

```powershell
$profile = Join-Path $env:LOCALAPPDATA 'MinIla-FrontendLocal-R0'
$enrollment = ConvertTo-SecureString (Get-Content -LiteralPath (Join-Path $profile 'admin-totp.dpapi') -Raw).Trim()
[Net.NetworkCredential]::new('', $enrollment).Password
```

After automated activation, use the browser sign-in in step 4 below. Steps 1–3 are for manual activation on a new profile.

Use `-Bootstrap` only for first-time provisioning. Restart with `-Action Start` so the enrolled account and its MFA key survive. The profile's private `staff` subdirectory contains `bootstrap.json` and the captured `email-proof.json` and `phone-proof.json` files after requesting each proof. Use their values in the local browser only. Do not copy the files, password, proof codes, or TOTP setup URI into logs or source control. The local identity is `frontend-admin@example.test` and the operator chooses its password on the fixture password page.

For frontend integration, serve the frontend on a trusted HTTPS loopback origin. With the backend on `3443`, an example frontend origin is `https://127.0.0.1:3444`. Set `$env:LOCAL_FRONTEND_PORTAL_PORT = '3444'` before starting the backend. Proxy both `/v1` and `/__local/identity` from that origin to `https://127.0.0.1:3443`. Preserve the original HTTP Host and Origin, keep upstream TLS verification enabled, and use the backend's public certificate as the proxy trust anchor. Serve the frontend at the existing callback destinations `/onboarding`, `/sign-in/continue`, and `/sign-in/error`. Use same-origin requests with cookies and no bearer header.

1. Get `/v1/staff-auth/context` and use its current `csrfToken` on unsafe requests. POST the bootstrap token to `/v1/staff-onboarding/accept`, then POST `/v1/staff-onboarding/password`. Navigate to the returned fixture URL and set a password of 12–128 characters.
2. POST `/v1/staff-auth/login` with `{"destination":"ONBOARDING"}`, navigate to the returned URL, and enter the chosen password. The provider redirects through the real Staff callback. Read context again for the current flow step and CSRF token.
3. Use `/v1/staff-onboarding/email/proof` with `SEND` then `VERIFY` and the private email capture. Use `/v1/staff-onboarding/phone/send-otp` and `/phone/verify-otp` with the private phone capture. Enroll and confirm TOTP through `/v1/staff-auth/totp/enrollment` and `/enrollment/confirm`; keep the authenticator entry local. Activate with `/v1/staff-onboarding/activate`, names, and a fresh `Idempotency-Key`.
4. Open a fresh browser profile or clear the local site's cookies after activation, as the consumed onboarding flow cookie is HttpOnly. Get a fresh context and log in with destination `HOME`. Use `/v1/staff-auth/totp/challenge` and `/v1/staff-auth/totp/verify` to obtain the Staff session. Wait for a fresh authenticator code if the enrollment code was already consumed. Read `/v1/staff-auth/session`, then use routes such as `GET /v1/admin/packages` and `GET /v1/admin/governorates`. Send the current session CSRF token with `DELETE /v1/staff-auth/session` to sign out.

For a disposable automated check, start with `-Bootstrap` on a fresh isolated database and leave the portal on the default port. Use a disposable profile for this check. It consumes the bootstrap reservation, creates a random password and TOTP enrollment without exposing them, and signs the account out. For a profile intended for interactive frontend work, complete the browser setup above with your own password and authenticator:

```powershell
$profile = Join-Path $env:LOCALAPPDATA 'MinIla-FrontendLocal-R0'
node tools/frontend-local/staff-smoke.mjs (Join-Path $profile 'loopback.cer') (Join-Path $profile 'staff')
```

## Start over after an expired bootstrap flow

Keep the old database and fixture directory together. Use a separate browser profile and a new local stack on HTTPS port 3445, PostgreSQL port 15433, and Redis port 16380. The bootstrap service already gives a new reservation 24 hours. The fixture's five-minute deadline applies to the approval used to create that reservation. The browser flow still expires after 15 minutes. Open the first Staff context only when you're ready to finish password setup, OIDC, both contact proofs, TOTP, and activation in one sitting. Obtain proof codes from the new profile's private state directory.

On Windows native, from the repository root with the installed Node on PATH:

```powershell
npm run build
.\tools\frontend-local\windows.ps1 -Action Setup -FreshProfile
.\tools\frontend-local\windows.ps1 -Action Trust -FreshProfile
.\tools\frontend-local\windows.ps1 -Action Start -FreshProfile -Bootstrap
```

`-FreshProfile` sets the Staff portal origin to `https://127.0.0.1:3444`. Serve the frontend there and proxy `/v1` and `/__local/identity` to `https://127.0.0.1:3445`. Preserve the portal Host and Origin and verify upstream TLS using `%LOCALAPPDATA%\MinIla-FrontendLocal-Fresh\loopback.cer`. The local identity password forms use `Referrer-Policy: strict-origin` so form submissions retain the portal Origin without sending the referring URL path or query.

In another terminal, run `.\tools\frontend-local\windows.ps1 -Action Smoke -FreshProfile` for direct HTTPS checks against the backend using the portal Host. Open `https://127.0.0.1:3444` in the browser and follow the interactive onboarding steps above using `%LOCALAPPDATA%\MinIla-FrontendLocal-Fresh\staff`. Omit `-Bootstrap` after activation. To stop the new stack, press Ctrl+C in its terminal, then run `.\tools\frontend-local\windows.ps1 -Action Stop -FreshProfile`.

If PostgreSQL port 15433 is already in use, identify the listener and any directly associated Windows service before deciding who owns it:

```powershell
Get-NetTCPConnection -LocalPort 15433 -State Listen | ForEach-Object {
  $owner = $_.OwningProcess
  Get-CimInstance Win32_Process -Filter "ProcessId=$owner" |
    Select-Object ProcessId, ParentProcessId, Name, ExecutablePath
  Get-CimInstance Win32_Service -Filter "ProcessId=$owner" |
    Select-Object Name, DisplayName, State
}
```

PostgreSQL may be a child of a service wrapper. If the listener has no direct service match, use its parent PID to identify the wrapper. If the owner has authorized database access, `SHOW data_directory` on that instance confirms the cluster path. A missing frontend-local profile does not make the listener disposable. Leave it running and choose a free dedicated port for the new profile:

```powershell
.\tools\frontend-local\windows.ps1 -Action Setup -FreshProfile -PostgresPort 15434
.\tools\frontend-local\windows.ps1 -Action Trust -FreshProfile -PostgresPort 15434
.\tools\frontend-local\windows.ps1 -Action Start -FreshProfile -PostgresPort 15434 -Bootstrap
```

Pass the same `-PostgresPort` override on subsequent commands for that profile, including `Stop`. This changes only the isolated PostgreSQL port. Vite still listens on 3444 and the backend on 3445.

For Vite, copy [vite-https.example.mjs](vite-https.example.mjs) into the frontend and call its `localFrontendHttps` helper as the `server` value in the existing Vite configuration. Point `backendCertificate` to the public `loopback.cer` and supply the frontend PFX and its password from the current process. The helper uses the public certificate as the upstream CA, keeps TLS verification enabled, and preserves the portal Host. On the same Windows account, the fresh profile's `loopback.pfx` and DPAPI-protected `tls.dpapi` can also supply Vite's listener. Keep the PFX, decrypted passphrase, and enrollment URI private. With a separate frontend certificate, use that certificate for Vite's listener and keep the backend's public certificate as the upstream CA.

For Docker, use the commands in the next section in a fresh PowerShell terminal with these exact substitutions. Use only one stack on these alternate ports at a time.

| Replace everywhere | With |
| --- | --- |
| `min-ila-frontend-pg` | `min-ila-frontend-fresh-pg` |
| `min-ila-frontend-redis` | `min-ila-frontend-fresh-redis` |
| `15432` | `15433` |
| `16379` | `16380` |
| `3443` | `3445` |

Before `npm run start:frontend-local`, also set `$env:LOCAL_FRONTEND_DB_PORT = '15433'`, `$env:LOCAL_FRONTEND_REDIS_PORT = '16380'`, `$env:LOCAL_FRONTEND_PORT = '3445'`, and `$env:LOCAL_FRONTEND_PORTAL_PORT = '3444'`. Use the same frontend proxy configuration with the Docker setup's public certificate as the upstream trust anchor. For direct backend curl checks, add `-H 'Host: 127.0.0.1:3444'`. Keep the newly generated `$tls\staff` directory and the fresh PostgreSQL container together. To keep the fresh database across container stops, remove `--rm` from its `docker run` command and use `docker start min-ila-frontend-fresh-pg` when restarting. Use `LOCAL_FRONTEND_BOOTSTRAP=0` after activation.

## Docker alternative

Use Node 24, Docker with PostgreSQL 18 and Redis 7.4, and OpenSSL. Run from the repository root in a fresh PowerShell session. These commands create disposable databases and a one-day local certificate. Keep the TLS private key outside the repository. Use new container names and ports if the examples are already in use.

```powershell
npm ci
npm run build

$env:NODE_ENV = 'development'
$env:LOCAL_FRONTEND_DB_PASSWORD = node -p "require('node:crypto').randomBytes(24).toString('hex')"
$env:POSTGRES_PASSWORD = $env:LOCAL_FRONTEND_DB_PASSWORD
docker run --rm -d --name min-ila-frontend-pg -p 127.0.0.1:15432:5432 --env POSTGRES_PASSWORD --env POSTGRES_USER=min_ela_frontend_local --env POSTGRES_DB=min_ela_frontend_local postgres:18-alpine
Remove-Item Env:POSTGRES_PASSWORD
docker run --rm -d --name min-ila-frontend-redis -p 127.0.0.1:16379:6379 redis:7.4-alpine

# Wait for both probes to succeed before continuing.
docker exec min-ila-frontend-pg pg_isready -h 127.0.0.1 -U min_ela_frontend_local -d min_ela_frontend_local
docker exec min-ila-frontend-redis redis-cli -n 15 PING

$env:DB_HOST = '127.0.0.1'
$env:DB_PORT = '15432'
$env:DB_USERNAME = 'min_ela_frontend_local'
$env:DB_PASSWORD = $env:LOCAL_FRONTEND_DB_PASSWORD
$env:DB_DATABASE = 'min_ela_frontend_local'
npm run migration:run -- --transaction all
if ($LASTEXITCODE) { throw 'Disposable database migration failed' }

$tls = Join-Path $env:LOCALAPPDATA ("min-ila-local-tls-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tls | Out-Null
$env:LOCAL_FRONTEND_TLS_CERT = Join-Path $tls 'cert.pem'
$env:LOCAL_FRONTEND_TLS_KEY = Join-Path $tls 'key.pem'
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=127.0.0.1' -addext 'subjectAltName=IP:127.0.0.1' -keyout $env:LOCAL_FRONTEND_TLS_KEY -out $env:LOCAL_FRONTEND_TLS_CERT
if ($LASTEXITCODE) { throw 'Local certificate generation failed' }
$env:LOCAL_FRONTEND_STAFF_STATE = Join-Path $tls 'staff'
$env:LOCAL_FRONTEND_BOOTSTRAP = '1'
npm run start:frontend-local
```

In another PowerShell terminal, set `$cert` to the generated **public** certificate file. Use the certificate as the trust anchor for these requests. For browser use, trust the public certificate locally and use the exact portal origin `https://127.0.0.1:3443`.

```powershell
curl.exe --cacert $cert --silent --show-error --output NUL --write-out "%{http_code}`n" https://127.0.0.1:3443/v1/health/ready
curl.exe --cacert $cert --silent --show-error --output NUL --write-out "%{http_code}`n" https://127.0.0.1:3443/v1/staff-auth/context
curl.exe --cacert $cert --silent --show-error --output NUL --write-out "%{http_code}`n" https://127.0.0.1:3443/v1/staff-auth/session
curl.exe --cacert $cert --silent --show-error --output NUL --write-out "%{http_code}`n" https://127.0.0.1:3443/v1/admin/audit-events
```

Expect 200 for readiness and context, and an authentication denial for session and Admin Audit. The context response issues a secure flow cookie and CSRF token. Keep them out of terminal logs. Stop the launcher with Ctrl+C, then stop only the two disposable containers created above.

Set `LOCAL_FRONTEND_BOOTSTRAP=0` for subsequent starts on the same fixtures. Keep the fixture state directory and database together if you retain them. The launcher binds to `127.0.0.1`, uses the PostgreSQL database and login `min_ela_frontend_local`, and selects Redis database 15. `LOCAL_FRONTEND_PORT`, `LOCAL_FRONTEND_DB_PORT`, and `LOCAL_FRONTEND_REDIS_PORT` override the example ports. Use dedicated local services on distinct ports. PostgreSQL port 5432 and Redis port 6379 are rejected. The launcher ignores the repository's `.env` and does not migrate or seed. Staff identity, SMS, and email use local fixtures when the state directory is configured. Without that directory the launcher retains the original R0-only setup. The CSRF key is generated in-process, so request a new flow after restarting.
