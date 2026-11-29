# Security

My Casino is a virtual-credit casino demo. Public identifiers are nonpayable demo labels. Game credits and game history are stored in the player's browser.

Owner authentication uses a scrypt password hash and an encrypted authenticator key. The server stores hashes of session tokens and checks the request origin and a session-bound CSRF token for writes. Each wallet change consumes a fresh authenticator code and creates an immutable SQLite history row.

Serve the owner panel over HTTPS outside loopback. Keep the encryption key, bootstrap secret and SQLite files private. Persist the key and database across restarts and store backups with restricted access. Never include credentials or authenticator keys in an issue report.

For a suspected vulnerability, use GitHub's private vulnerability reporting if available, or contact the repository owner privately.
