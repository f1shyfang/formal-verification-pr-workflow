# Login and crash recovery on this Mac

Two user LaunchAgents are installed under `~/Library/LaunchAgents`:

| Label                            | Owns                                                                |
| -------------------------------- | ------------------------------------------------------------------- |
| `dev.michaelf.formal-pr.engine`  | Local engine and authenticated dashboard supervisor                 |
| `dev.michaelf.formal-pr.webhook` | Webhook-only gateway, Cloudflare tunnel and GitHub URL registration |

Both use `RunAtLoad=true`, `KeepAlive=true` and a 15-second restart throttle. `launchd` cleans up remaining child processes when a supervisor exits. PostgreSQL already has the `homebrew.mxcl.postgresql@18` login service with restart enabled. The engine can retry startup while dependencies become available; the webhook helper waits for engine health before creating a tunnel.

The installed definitions use absolute Node/script paths and a fixed executable search path, so login does not depend on an interactive shell or `nvm` initialization. The working directory is this checkout. Rerun installation after moving the checkout or removing/replacing its installed Node binary.

## Controls

Run from the repository root:

```sh
node scripts/local-services.mjs status
node scripts/local-services.mjs restart engine
node scripts/local-services.mjs restart webhook
```

`node scripts/local-services.mjs install` installs or refreshes both definitions and starts them immediately. `stop` unloads both jobs until their next installation or login. `uninstall` unloads them and removes their two plist files; credentials, database, webhook state and logs remain available. Use these controls while the login agents own ports 3000, 4318 and 4319.

Logs are in `~/Library/Logs/ScopedPRReview`, with separate `.out.log` and `.err.log` files for each label. The log directory is mode 0700, and the job umask makes log files private. The plists are mode 0600 and contain paths, local database configuration and spending limits. API keys, the webhook HMAC secret and GitHub credentials remain in their existing ignored files or keychain and are read at launch.

## Tunnel URL updates

Each new Quick Tunnel URL is checked for HTTPS readiness, then the helper updates the existing managed GitHub webhook and enables it. Hook ID `711289619` is preserved. A changed URL within the same helper process also schedules registration. State is written atomically with mode 0600. During an interrupted update, both the old URL and pending URL are retained so the next process can recognize its hook whether GitHub applied the previous PATCH or not. A lost create response is reconciled by URL instead of blindly creating another hook. Unrelated hook changes are refused.

The tunnel process does not inherit the model key, read token or database credential. Public ingress still accepts only `POST /webhooks/github`, with HMAC/repository authorization enforced by the local engine. Read APIs and the dashboard remain on loopback.

Availability follows the logged-in Mac: sleep, logout or loss of networking can interrupt delivery. The services reconnect or restart when available. Accepted discovery/review jobs remain durable; missed GitHub deliveries can be redelivered or reconciled after recovery. Scheduled missed-delivery reconciliation remains deferred.

## Spending and observed checks

The engine LaunchAgent explicitly supplies `SESSION_BUDGET_USD=0.50` and `PER_RUN_BUDGET_USD=0.05`, as well as the dedicated local PostgreSQL URL. The existing durable reservation ledger is reused across crashes and logins; restarts do not grant a new allowance.

Five focused tests passed for login-agent configuration, private atomic state, recovery before/after an interrupted GitHub PATCH, reconciliation after a lost create response, and refusal to overwrite unrelated hooks. The installed plist files were linted and both jobs bootstrapped successfully in the current GUI login session.

A real engine-child `SIGKILL` caused its supervisor to exit and `launchd` to restore a healthy engine in 5,353 ms. A webhook-supervisor `SIGKILL` terminated its old tunnel child; the replacement produced a different URL and refreshed the same active GitHub hook in 83,575 ms, including public DNS readiness. A real GitHub redelivery then returned `202` in 0.47 seconds. Read routes remained blocked with `404`, and review/reservation counts stayed unchanged. Actual logout/reboot was not performed.

See [recovery evidence](local-services-test.json). No additional model calls were needed: the reservation total remains $0.0125985, with the $0.50 demo cap below the user's $3 limit.
