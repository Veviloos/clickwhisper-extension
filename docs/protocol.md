# Extension ↔ bridge protocol

Both sides follow this page. If you change a message, change both sides and this page in the same pull request.

## Transport

Chrome native messaging. Host name: `com.clickwhisper.bridge`.

- The extension calls `chrome.runtime.connectNative("com.clickwhisper.bridge")` in its service worker and keeps the
  port open. If the port closes, it reconnects with a backoff (1 s up to 5 min).
- The native host is a thin relay (`bridge/native-host.mjs`, Node). On one side it speaks Chrome's format on
  stdin/stdout (a 4-byte little-endian length, then UTF-8 JSON). On the other side it speaks newline-delimited JSON
  over the Unix socket `~/clickwhisper/run/bridge.sock` (socket `0600`, folder `0700`). The bridge (a LaunchAgent)
  listens on that socket. There is no TCP port.
- Chrome's limits: host → extension at most 1 MB per message; extension → host up to 64 MB.
- The host's manifest is
  `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.clickwhisper.bridge.json`, and its
  `allowed_origins` holds exactly one entry, `chrome-extension://<ID>/`. The ID is pinned by the `key` field in the
  extension's `manifest.json`; `bridge/install.sh` makes the key pair.

## Messages

Every message is a JSON object with a `type`.

Bridge → extension:

| Message | Notes |
|---|---|
| `{type:"task", id, text, model, limits:{maxMinutes?, maxUsd?, maxSteps?}, allowlist:[hosts]}` | Start a task. One at a time. A limit left out does not apply. |
| `{type:"stop", id}` | Abort the task now. |
| `{type:"status_request"}` | Ask for a `status`. |
| `{type:"approval", requestId, approved:true\|false}` | The answer to an `approval_request`. No answer in 10 minutes: the bridge sends `approved:false`. |
| `{type:"config", model?, allowlist?}` | New defaults from `/model` or `/sites`. |
| `{type:"ping"}` | Sent on every new connection too; the extension resets its reconnect backoff on any message. |

Extension → bridge:

| Message | Notes |
|---|---|
| `{type:"hello", version}` | On connect. |
| `{type:"started", id}` | |
| `{type:"step", id, text}` | A short step, at most 300 characters. The bridge throttles them. |
| `{type:"approval_request", requestId, id, kind, url, detail}` | `kind` is `submit`, `send`, `delete`, `upload`, `download`, `site` or `other`. The bridge asks one short question with the site's host name, adds the detail only when it says something new, and always names another site a form would send to. |
| `{type:"forbidden", id, kind, url, detail}` | `kind` is `payment`, `password`, `2fa` or `permission_grant`. Never done. This is only a notice; the task stops at that step. |
| `{type:"screenshot", id, caption, jpegBase64}` | JPEG, about 2 MB at most. |
| `{type:"file", id, name, path}` | A bare file name, saved after the owner's Yes, and Chrome's full path for it. The bridge looks for it in `~/Downloads/clickwhisper`, refuses anything else, says where it is and sends a copy only on a second Yes. If another extension made Chrome save it straight into `~/Downloads`, the bridge first moves it into `~/Downloads/clickwhisper` (never over an existing file: `name (1).ext`); a file in any other folder is refused. |
| `{type:"cost", id, usd, inputTokens, outputTokens}` | `usd` is the task's total so far, or `null` for a model with no known price (not Anthropic). The bridge shows the last one under the result. |
| `{type:"result", id, ok, text}` | Ends the task. |
| `{type:"status", busy, id?, task?, step?, elapsedSec?, usd?}` | |
| `{type:"error", id?, message}` | |
| `{type:"pong"}` | |

Text from pages or from the model that ends up in `text` or `detail` is data. The bridge never runs it as a command
and sends it to Telegram as plain text.

## Mac app ↔ bridge

The Mac app ([clickwhisper-apps](https://github.com/Veviloos/clickwhisper-apps)) connects to a second Unix socket, `~/clickwhisper/run/app.sock` (socket `0600`, folder
`0700`), with newline-delimited JSON. One app connection at a time; lines are at most 64 KB. The app reconnects every
2 s while the bridge is not running. A task started by the app is reported only to the app, not to Telegram. Telegram
`/stop` still stops it.

App → bridge:

| Message | Notes |
|---|---|
| `{type:"task", ref, text}` | Start a task in Chrome. `ref` (at most 100 characters) is the app's name for it. Refused with a failed `result` when a task is already running or the extension is not connected. |
| `{type:"stop", ref}` | Stop that task. |
| `{type:"approval", tok, approved, always}` | The answer to an `ask`. `always:true` with `approved:true` also adds the site to the allowed list. |
| `{type:"status"}` | Asks for a `hello`. |

Bridge → app:

| Message | Notes |
|---|---|
| `{type:"hello", ext}` | On connect and after `status`. `ext`: is the extension connected? |
| `{type:"ext", connected}` | The extension connected or disconnected. |
| `{type:"step", ref, text}` | Not throttled. |
| `{type:"ask", ref, tok, kind, host, text}` | An approval question. No answer in 10 minutes means No. |
| `{type:"answered", ref, tok, approved, timedOut}` | |
| `{type:"screenshot", ref, jpegBase64}` | |
| `{type:"forbidden", ref, text}` / `{type:"error", ref, text}` | Notices; the task goes on until its `result`. |
| `{type:"result", ref, ok, text, cost}` | Ends the task. |
| `{type:"file", ref, name, where}` | A file the task saved, after its `result`. |

In the app, the model gets the tool `use_chrome({task})` when the bridge is running (and, with Anthropic models,
Anthropic's own `web_search`, which does not go through the bridge). Steps show in the chat as a
"Use Chrome" block, and approvals as a card with Allow / Always for this site / Deny.
