# My Casino

Play Crash, Dice, Mines, Roulette, Blackjack, Baccarat, Plinko, Keno and Wheel with virtual credits. Credits have no cash value. The lobby and the private owner panel share the same SQLite database for demo wallet identifiers. Each player's credit balance and rounds stay in that player's browser.

## Start in VS Code

Install **Node.js 24 LTS** with npm. Extract the source ZIP, open the extracted folder containing `package.json` with **File → Open Folder** in VS Code, and select **Terminal → New Terminal**.

**Windows PowerShell**

```powershell
node --version
npm.cmd ci
npm.cmd run setup:local
npm.cmd run build
npm.cmd start
```

**macOS or Linux**

```sh
node --version
npm ci
npm run setup:local
npm run build
npm start
```

Keep the terminal running and use these addresses.

- [Lobby](http://localhost:3001/)
- [Owner panel](http://localhost:3001/owner)

## First owner and wallet settings

1. In VS Code, open `.env` and copy the `OWNER_BOOTSTRAP_SECRET` value into the setup form at [localhost:3001/owner](http://localhost:3001/owner). The setup command generates the bootstrap secret and encryption key independently, saves them in the Git-ignored `.env`, and preserves the file when rerun. See [.env.example](.env.example) for the settings.
2. Add a time-based account in your authenticator app using the displayed key. Choose a username and a password of at least 12 characters, then enter the six-digit code to create your owner account. Afterward, clear the `OWNER_BOOTSTRAP_SECRET` value from `.env`. Keep `OWNER_ENCRYPTION_KEY` private and unchanged so the owner can still sign in after a restart.
3. Select the exact asset and network in **Network route**. Enter an uppercase identifier beginning with `DEMO_`, choose visibility, set virtual fees and limits, and enter a reason. Enter a fresh authenticator code and select **Save settings**. Codes used for sign-in or another save cannot be reused. If needed, wait for the next code.
4. Review **Version history**, then reload the lobby. The lobby shows enabled identifiers. Disabling or archiving a route hides it from visitors and preserves its history.

| Asset | Network |
| --- | --- |
| BTC | Bitcoin |
| ETH | Ethereum |
| USDT | Ethereum |
| USDT | BNB Smart Chain (BSC) |
| BNB | BNB Smart Chain (BSC) |
| SOL | Solana |
| GRAM | TON |

The two USDT routes start enabled with distinct demo identifiers. The other five start disabled and can be configured independently. Every identifier is intentionally nonpayable.

## Restart and test

Press **Ctrl+C** in the VS Code terminal and rerun `npm.cmd start` on Windows or `npm start` on macOS/Linux. Reuse the same folder, `.env` and `data/casino.sqlite`. The owner account, route settings, and version history persist across restarts. Keep `data/` and `.env` private and preserve them together when moving a local installation. Stop the app before copying them.

To run automated checks, use `npm run typecheck`, `npm run build`, and `npm run test:server` (use `npm.cmd` in PowerShell). The server tests use temporary SQLite files and generated test credentials. The Supabase material in the repository records earlier design work. The local app uses Fastify and SQLite.
