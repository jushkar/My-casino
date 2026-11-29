# My Casino

My Casino is a virtual-credit casino demo. Play Crash, Dice, Mines, Roulette, Blackjack, Baccarat, Plinko, Keno and Wheel in the browser. Virtual credits have no monetary value. Public wallet identifiers use the `DEMO_*` format and cannot receive funds.

## Run locally

Use Node.js 24 or newer. Build the React app and serve it through Fastify so the public site and owner API share an origin.

```sh
npm ci
npm run test:server
npm run build
node --env-file=.env server/index.js
```

Before starting the server, configure the values in [.env.example](.env.example) in your environment or an ignored `.env` file with restricted permissions. Generate the encryption key and bootstrap secret independently with `openssl rand -hex 32`. Set `OWNER_DATA_FILE` to a file on persistent storage. SQLite applies migrations when the server starts. Keep the encryption key stable across restarts and backups. Back up the database using SQLite's backup tooling while the service is running.

The local defaults listen on loopback port 3001. For an iPad or any remote browser, run behind a private HTTPS endpoint and set `APP_ORIGIN` to its exact origin, including the port if applicable. Set `HOST` and `PORT` for the private proxy or preview service. HTTPS mode uses Secure, HttpOnly, SameSite=Strict owner cookies. When using a cloud preview, connect through its authenticated HTTPS URL.

## Owner setup and wallet changes

1. Open `/owner` in Safari and enter the environment's bootstrap secret.
2. In your authenticator app, add a time-based account manually using the key displayed in Safari. Return to Safari and choose a username and a password of at least 12 characters. Enter the six-digit authenticator code and create the account.
3. After setup, remove `OWNER_BOOTSTRAP_SECRET` from the environment. The database prevents another setup even if the original value is still present.
4. Select the exact asset and network in **Network route**. Enter a `DEMO_*` identifier, visibility, demo fees and limits, and the reason for the change. Enter a fresh authenticator code and tap **Save settings**. If you used the current code to sign in or save another route, wait for the next code.
5. Inspect **Version history** and reload the lobby from another browser session. Only enabled routes with identifiers appear in the lobby and the virtual-credit wallet.

On a fresh database, both USDT routes start enabled with distinct demo identifiers. The other routes start disabled. Supported routes are BTC on Bitcoin, ETH on Ethereum, USDT on Ethereum, USDT on BNB Smart Chain, BNB on BNB Smart Chain, SOL on Solana and GRAM on TON. The two USDT routes have independent settings and history. The server stores owner authentication, sessions, settings and version history in SQLite. Game credits and game history remain local to each player's browser.

Earlier provider-based prototypes and their evidence are historical. The current build, server and acceptance tests use SQLite and run without external account credentials.
