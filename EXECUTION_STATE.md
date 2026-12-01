# My Casino execution state

## 2026-12-01 · Local source delivery

The active implementation on `codex/sqlite-owner` uses React/Vite, Fastify, and persistent SQLite. This pass started from the verified remote HEAD `6232db38c49b8daf360f1235ceadb28f92e1340e`. The earlier Supabase and hosted preview records describe historical work. The prior execution log remains in Git history at that baseline.

- The lobby links to all nine virtual-credit games. The placeholder Transactions page was removed, and old bookmarks go to the actual statistics and round history. The demo credit refill and game mechanics remain available.
- `/owner` supports single-use local bootstrap, password and authenticator sign-in, session expiry, origin and CSRF checks, throttling, and fresh authenticator codes for wallet changes. SQLite stores the seven independent routes, versions, and owner sessions. Disabled and archived identifiers remain private. Duplicate request IDs replay their original successful result after later route edits.
- `npm run setup:local` creates a Git-ignored `.env` with two independent random secrets. `npm start` loads that file and serves both pages at `http://localhost:3001`. [README](README.md)
- The source contains a dependency lockfile, SQLite migration, and placeholder configuration. The local owner is created by the recipient.

## Checks

| Check | Result |
| --- | --- |
| Clean `npm ci` from an extracted source tree | Passed on Linux with Node.js 24.22.1 and npm 11.9.0 |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| `npm run test:server` | Passed. The suite covers setup, sign-in, authorization, origin and CSRF, MFA replay, throttling, exact route inventory, visibility, stale and duplicate edits, SQLite reopen and session expiry |
| `npm run setup:local` followed by a second invocation | Passed. Confirmed distinct secrets, documented defaults, restricted file mode on Linux, and preservation of the existing file |
| Fastify injection against the production build | Passed for the lobby, `/owner`, first-owner availability and both initial USDT demo routes |
| Manual acceptance | Pending on the recipient's laptop. No browser QA, live preview, or deployment ran for this delivery |

The active automated server suite uses temporary SQLite files. Earlier browser and PostgreSQL tests remain historical.
