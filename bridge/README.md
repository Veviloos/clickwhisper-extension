# Bridge (Telegram ↔ Chrome extension)

Small Node program (no npm dependencies) that lets one Telegram user send tasks to the
Clickwhisper Chrome extension and get steps, screenshots, files and results back.
The project display name lives only in `project.json`.

License: Apache-2.0 (see the `LICENSE` file at the repository root).

## Pieces

| File | What it does |
|---|---|
| `bridge.mjs` | Long-running process (macOS LaunchAgent). Telegram long polling (`getUpdates`, outbound HTTPS only) and a Unix socket server for the native host. |
| `native-host.mjs` | Chrome Native Messaging host. Thin relay: stdin/stdout (4-byte LE length + JSON) ↔ Unix socket (newline-delimited JSON). |
| `install.sh` / `uninstall.sh` | macOS, no sudo, idempotent, `--dry-run`. Uninstall moves files to `~/.Trash`, never deletes. |
| `project.json` | Project display name (one place). |
| `config.example.json`, `secrets.env.example` | Templates. The real files live in `~/clickwhisper/` and are never committed. |
| `test/` | `node --test test/*.test.mjs` (no network, Telegram is mocked). |

Message format: see `docs/protocol.md` at the repository root.

Install steps: the main `README.md` (English) or `docs/install.el.md` (Greek, step by step).

Runtime layout (created by `install.sh`, all under `$HOME`):

```
~/clickwhisper/
  bridge/          code + native-host.sh (wrapper with absolute node path)
  config.json      0600  owner_id, model, allowlist, limits
  secrets.env      0600  TELEGRAM_BOT_TOKEN
  run/bridge.sock  0600  (dir 0700)
  run/app.sock     0600  the Mac app's connection (see docs/protocol.md)
  logs/bridge.log  rotated at ~5 MB

~/Downloads/clickwhisper/   files saved by tasks; the only folder files may be sent from
```

## Commands (Telegram)

Plain text = new task (one at a time). `/stop`, `/status`, `/model [default|haiku|sonnet|opus|<name>]`,
`/sites`, `/sites add <host>`, `/sites remove <host>`, `/help`.

## Security

- **No listening TCP port.** Telegram is reached by outbound long polling. The extension
  reaches the bridge through Chrome Native Messaging and a Unix socket inside a `0700`
  directory (socket `0600`). Any process running as the same macOS user can connect to
  that socket, or to `app.sock`; the bridge does not authenticate them beyond file permissions.
- **Single owner.** Messages and button presses are accepted only from `owner_id`, and only
  in the private chat with that user. Everything else is dropped silently and logged.
- **Approvals.** `approval_request` becomes a Yes/No inline keyboard. Each button works once
  (random one-time token in `callback_data`). No answer in 10 minutes = No.
- **Limits (optional, none by default).** `maxMinutes` is enforced by the bridge itself (it sends `stop`). `maxUsd` and
  `maxSteps` are passed to the extension, which enforces them. A limit that is not set does not apply.
  The bridge checks them at start: `maxMinutes` 1–1440 (whole minutes), `maxUsd` 0.01–100,
  `maxSteps` 1–1000 (whole steps). Anything else stops the start with a message saying which value is wrong.
- **Files.** `file` messages carry a bare name (and the path Chrome saved it to). The bridge
  offers a file only if the name has no `/`, `\`, `..` or NUL, the folder `~/Downloads/clickwhisper`
  is not a symlink, and the file is opened with `O_NOFOLLOW` (no symlinks), is a regular file,
  has a single hard link and is ≤ 50 MB. A file another extension made Chrome save straight
  into `~/Downloads` is moved into that folder first (never over an existing file). The copy
  goes to Telegram only after the owner's second Yes. Anything else is refused and logged.
- **Secrets.** `config.json` and `secrets.env` must be `0600` (no group/other bits) or the
  bridge refuses to start. The log redacts the token and anything shaped like a Telegram bot
  token or an Anthropic key.
- **Untrusted text.** Text coming from the extension, web pages or the model is treated as
  data: it is sent to Telegram as plain text (no `parse_mode`) and is never executed.
- **Native messaging manifest** allows exactly one origin, `chrome-extension://<ID>/`. The ID
  is pinned by the `key` field the installer generates (the private key stays in
  `~/clickwhisper/extension-key.pem`, `0600`, git-ignored).
- **Never commit** `secrets.env`, `config.json`, `*.pem`, `logs/`, `run/`, `downloads/`
  (see `.gitignore`).

Report security problems privately, as `SECURITY.md` at the repository root says, not in a public issue.
