# My Casino

Play Crash, Dice, Mines, Roulette, Blackjack, Baccarat, Plinko, Keno and Wheel with virtual credits. Credits have no cash value. The lobby and the private owner panel share the same SQLite database for demo wallet identifiers. Player accounts store balances, credit movements and game rounds in SQLite. Guest play still uses a separate browser-only balance. The two balances never mix.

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
- [Player account](http://localhost:3001/#/account)
- [Owner panel](http://localhost:3001/owner)

## First owner and wallet settings

1. In VS Code, open `.env` and copy the `OWNER_BOOTSTRAP_SECRET` value into the setup form at [localhost:3001/owner](http://localhost:3001/owner). The setup command generates the bootstrap secret and encryption key independently, saves them in the Git-ignored `.env`, and preserves the file when rerun. See [.env.example](.env.example) for the settings.
2. Add a time-based account in your authenticator app using the displayed key. Choose a username and a password of at least 12 characters, then enter the six-digit code to create your owner account. Afterward, clear the `OWNER_BOOTSTRAP_SECRET` value from `.env`. Keep `OWNER_ENCRYPTION_KEY` private and unchanged so the owner can still sign in after a restart.
3. Select the exact asset and network in **Network route** and choose **Edit identifier**. Enter an uppercase identifier beginning with `DEMO_`, choose visibility, set the demo deposit and withdrawal flags, a flat fee and limits, and enter a reason. Enter a sample amount to preview the fee. Review the selected network and old and new identifiers before confirming. Enter a fresh authenticator code and select **Save settings**. Codes used for sign-in or another save cannot be reused. Owner sessions expire after 30 minutes of inactivity or eight hours from sign-in. If needed, wait for the next code.
4. Review **Version history**, then reload the lobby. The lobby shows enabled identifiers. Disabling or archiving a route hides it from visitors and preserves its history. The virtual withdrawal flag can open the route for simulated requests. Real deposits and payouts remain disabled.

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

## Preserve an existing owner installation

1. Stop the previous app with **Ctrl+C**. Back up its `.env` and entire `data/` folder together. For a custom `OWNER_DATA_FILE`, back up the database and any companion SQLite files at that path while the app is stopped.
2. Extract this version into a new folder. Copy the backed-up `.env` and database folder into it, preserving `OWNER_ENCRYPTION_KEY`. If the old path was absolute, set `OWNER_DATA_FILE` to the copied database. Keep it outside `public/` and `dist/`.
3. Follow the startup commands above. The setup script leaves an existing `.env` intact. Startup applies the additive migration automatically and keeps the owner, wallet configuration and history. Keep the pre-upgrade backup to restore the older version.

## Try the Stage 2 flows

- In **Player account**, register with or without a signup code. Every new account receives 25,000 nonredeemable credits once. A rejected code leaves the registration form available for correction. To make a code, go to **Signup bonus codes** in `/owner` and set a virtual-credit amount, expiry and redemption cap. Owner changes use a fresh authenticator code.
- Start a game through the lobby. Signed-in games settle against the SQLite balance. Crash uses server timing for manual and automatic cashout. An active Mines or Blackjack round can resume after reload or reconnection. Leaving explicitly, or 15 minutes of inactivity in Mines or Blackjack, forfeits its reserved stake. Due rounds are recorded when the server next reads or changes that account. Guest games remain independent.
- In `/owner`, enable an eligible wallet route, turn on **Demo withdrawal enabled**, and set the fee and range. In **Player account**, pick the route and confirm the displayed amount, fee and total. In `/owner`, select **Refresh requests and history**, choose a decision, give a reason and enter a fresh code. Approval finalizes the reserve and rejection returns it. The player can refresh their own request status. This flow sends no funds and requires no payment details.
- Restart with `npm start` from the same folder. Check the wallet versions and player balance. Signing out and signing in from another browser keeps the account balance. The SQLite directory and `.env` should remain private.

To run automated checks, use `npm run typecheck`, `npm run test:server`, `npm run test:games`, `npm run build`, and `npm run test:delivery`. Use `npm.cmd` in Windows PowerShell. Backend tests use temporary SQLite databases and synthetic accounts.
