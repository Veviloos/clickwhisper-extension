<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/wordmark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/brand/wordmark-light.svg">
    <img alt="Clickwhisper" src="assets/brand/wordmark-light.svg" width="420">
  </picture>
</h1>

Control your Chrome from Telegram — it clicks for you and asks before anything that matters.

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![CI](https://github.com/Veviloos/clickwhisper-extension/actions/workflows/ci.yml/badge.svg)](https://github.com/Veviloos/clickwhisper-extension/actions/workflows/ci.yml)
[![Platform: macOS](https://img.shields.io/badge/platform-macOS-lightgrey.svg)](#install-macos)

You send a message to your own Telegram bot, something like "find the opening hours of the library on example.org
and send me a screenshot". An AI agent does it in a Chrome window on your Mac and reports back. When it is about to
submit a form, send something, delete something, upload or download a file, or go to a site you did not list, it
stops and asks you with two buttons: Yes or No.

This is early software. Read [Limitations](#limitations-and-roadmap) before you trust it with anything important.

## Why

We wanted to hand small browser chores to an agent while away from the computer, without giving it a free hand.
Cloud browser agents need your logins on someone else's server. Local ones usually expect you to sit at the
keyboard and watch. Clickwhisper runs on your own Mac, ideally in its own Chrome profile, and asks you on your phone
before each step it recognises as one that changes something.

## How it works

```
  you, on Telegram
        │  task text, Yes/No buttons
        ▼
  Telegram Bot API
        ▲
        │  long polling (the bridge only makes outgoing HTTPS requests)
        │
  bridge  (Node, runs as a LaunchAgent on your Mac)
        │  Unix socket ~/clickwhisper/run/bridge.sock
  native host  (a thin relay that Chrome starts)
        │  Chrome native messaging
  extension  (ideally in a separate Chrome profile)
        │  chrome.debugger
  web pages

  The extension calls the model directly with your API key (Anthropic, OpenAI, Gemini, …).
```

There are two parts:

- **`extension/`** is the Chrome extension, built on an open-source browser agent (see [Credits](#credits)). We
  removed the telemetry, added the native messaging channel and made the rules stricter for tasks that come from the
  bridge.
- **`bridge/`** is a small Node program with no npm dependencies. It talks to one Telegram bot, accepts messages
  from one person, and relays tasks, steps, questions, screenshots and files.

The message format between them is in [docs/protocol.md](docs/protocol.md).

**Clickwhisper apps.** The desktop app for Mac and the Android app live in
[clickwhisper-apps](https://github.com/Veviloos/clickwhisper-apps). They use this extension and bridge to work in your
Chrome from a normal chat, with the same Allow / Deny questions.

## Safety model

What it is built to handle:

- **Only you can use the bot.** The bridge accepts messages and button presses only from the Telegram user ID in
  `config.json`, and only in a private chat. Everything else is dropped and logged.
- **Writes ask first.** Every click, Enter or upload that looks like submit, send, delete or upload is held until
  you press Yes. So is every download. Silence, a timeout (10 minutes), `/stop` or a lost connection all count as No.
  The detection is done by the browser control layer, not by the model, so a page cannot talk the model out of it.
- **Some things are never done.** Payments, typing a card number (in any field), passwords or one-time codes, and
  granting access (OAuth and similar) are refused in every case. You get a message, the task stops at that step. The values of such fields are
  hidden from the model.
- **Sites are listed.** A task may use only the sites on its allowlist (a host also covers its subdomains). The agent
  asks before it opens any other site. If you say Yes, that site is allowed for the rest of the task.
- **Limits, if you want them.** By default a task has no time, cost or step limit: you decide. Set them in
  `config.json` and a task that runs over stops. A spend limit at your model provider is a good backstop.
- **Page text is data.** Text from pages reaches the model inside marked boundaries. Text that
  comes back to Telegram is sent as plain text and never run as a command.
- **No listening port.** The bridge reaches Telegram with outgoing requests only. Chrome and the bridge talk
  through native messaging and a Unix socket in a `0700` folder.
- **Files stay in one folder, and you choose.** A download waits for your Yes before Chrome writes it, then lands
  in `~/Downloads/clickwhisper`. At the end of the task the bot says where it is and sends a copy to Telegram only if
  you say Yes again. It refuses paths, `..`, symlinks, hard links and anything over 50 MB.
- **Secrets stay out of the repo and the logs.** The bot token lives in `~/clickwhisper/secrets.env` (`0600`). The
  bridge will not start if that file or `config.json` can be read by others, and its log masks tokens and API keys.
- **No telemetry.** The extension talks to your model provider and the sites it opens. Nothing goes to us.

What it does not protect against:

- **Detection is best effort.** A button with an odd label, or a site that saves on every keystroke, can change
  something without asking. Keep allowlists short and use a Chrome profile without accounts you care about.
- **Your Mac user account.** Any program running as your macOS user can connect to the bridge's socket and pretend
  to be the extension, or read the bot token. The design assumes that account is yours alone.
- **Your Telegram account.** Whoever controls it controls the bot. Turn on Telegram's two-step verification.
- **A compromised machine, Chrome profile or model provider.**
- **Other extensions that name downloads.** Chrome lets only one extension decide a download's name. If another
  one does (Claude in Chrome does), Chrome saves the file in `~/Downloads` before your answer. On Yes the bridge
  moves it into `~/Downloads/clickwhisper` and offers it; on No it tells you the file is already there.

Found a hole? See [SECURITY.md](SECURITY.md).

## Install (macOS)

This takes about 15 minutes and a few commands in Terminal. You don't need admin rights.

You'll need a Mac with Chrome, Node 24 (step 3 shows how to get it) and an API key for a model (Anthropic, OpenAI,
Gemini, …) or a model running on your Mac. Prefer Greek? There's a step-by-step guide in
[docs/install.el.md](docs/install.el.md).

First, get the code. Open Terminal and run:

```sh
git clone https://github.com/Veviloos/clickwhisper-extension ~/src/clickwhisper-extension
cd ~/src/clickwhisper-extension
```

If macOS asks to install the "command line developer tools", click **Install** and run the command again. (Any
folder works except `~/clickwhisper` and `~/Downloads/clickwhisper`: Clickwhisper keeps its settings and the files it
downloads there.)

1. **Make a new Telegram bot.** In Telegram, open @BotFather, send `/newbot` and keep the token it gives you. Use a
   new bot, not one you already use for something else. Optionally send `/setjoingroups` and disable it.
2. **Find your Telegram user ID.** It is a number, not your @name. In Telegram, send any message to @userinfobot: it
   replies with your ID. Keep it for step 4.
3. **Get Node without sudo**, if you do not have it. Download the macOS `.tar.gz` of Node 24 from nodejs.org, then:

   ```sh
   mkdir -p ~/.local/node
   tar -xzf ~/Downloads/node-v24.*-darwin-arm64.tar.gz -C ~/.local/node --strip-components=1
   ```

4. **Install the bridge.** Look first, then do it:

   ```sh
   cd ~/src/clickwhisper-extension/bridge
   NODE_BIN="$HOME/.local/node/bin/node" ./install.sh --dry-run
   NODE_BIN="$HOME/.local/node/bin/node" ./install.sh
   ```

   It asks for your user ID and the bot token (the token is not shown while you type). It creates `~/clickwhisper`,
   the native messaging manifest, a LaunchAgent and a key pair that fixes the extension's ID. You can run it again;
   it keeps what is already there.

5. **Build the extension** with that key, so its ID matches the one the bridge allows:

   ```sh
   export PATH="$HOME/.local/node/bin:$PATH"   # if you installed Node in step 3
   cd ~/src/clickwhisper-extension/extension
   corepack pnpm install
   CLICKWHISPER_EXTENSION_KEY="$(cat ~/clickwhisper/extension-manifest-key.txt)" corepack pnpm build
   ```

6. **Pick a Chrome profile for the agent.** We recommend a new profile without signing in, so the agent cannot reach
   accounts you are logged into elsewhere. You can use your everyday profile instead, but then the agent can act in
   every account that profile is signed in to, with only the Yes/No questions and the allowlist in between. Keep
   Chrome's download location at `~/Downloads` (the default) and "Ask where to save each file" off: task files go to
   `~/Downloads/clickwhisper`, your own downloads are not touched.
7. **Load the extension.** In that profile open `chrome://extensions`, turn on Developer mode, click "Load unpacked"
   and pick `extension/dist`. The ID shown must equal `~/clickwhisper/extension-id.txt`. Leave "Allow access to file
   URLs" off.
8. **Configure the extension.** In its settings add a provider with an API key used only for this, add the models
   you want and choose the default one: Telegram tasks use it. Allow the Downloads permission when it asks. Without
   it every bridge task is refused.
9. **Check it.**

   ```sh
   launchctl print gui/$(id -u)/com.clickwhisper.bridge | grep -E 'state|last exit'
   tail -n 20 ~/clickwhisper/logs/bridge.log
   ```

   Then send `/help` to your bot.

To remove it, run `bridge/uninstall.sh` (try `--dry-run` first). It moves everything to the Trash and asks before
it moves `~/clickwhisper`. Remove the extension in `chrome://extensions`. Files from tasks stay in
`~/Downloads/clickwhisper`; delete that folder yourself if you want.

More detail: [extension/README_INSTALL.md](extension/README_INSTALL.md) and [bridge/README.md](bridge/README.md).

## Usage

Any plain message to the bot starts a task. One task runs at a time.

| Command | What it does |
|---|---|
| `/stop` | Stops the current task. |
| `/status` | What is running, the last step, time and cost so far. |
| `/model` | Shows the model. `/model default` (the one chosen in the extension), `/model haiku\|sonnet\|opus` or `/model <exact name>` switch it for the next tasks. |
| `/sites` | Shows the allowlist. |
| `/sites add <host>` | Adds a site, for example `/sites add example.com`. |
| `/sites remove <host>` | Removes one. |
| `/help` | The list above. |

While a task runs you get its steps (throttled, so your phone does not buzz every second) and Yes/No questions. At
the end you get the result with its cost, a screenshot of the last page and, if a file was saved, where it is with
the question whether to send a copy. Then the task's tabs close. Each button works once.

## Configuration

`~/clickwhisper/config.json` (keep it `0600`):

```json
{
  "owner_id": 123456789,
  "model": "default",
  "allowlist": ["example.com"]
}
```

- `owner_id`: your Telegram user ID.
- `model`: `default` uses the model chosen in the extension's settings. `haiku`, `sonnet` or `opus` use the first
  Anthropic model of that family you added there. Any other value must be the exact name of a model you added, of any
  provider; if it is not there, the task is refused and the bot lists the models that are.
- `allowlist`: hosts the agent may use without asking. `/sites` changes it from Telegram.
- `limits` (optional, none by default): for example `"limits": { "maxMinutes": 15, "maxUsd": 1, "maxSteps": 50 }`.
  Set only the ones you want. Ranges: `maxMinutes` 1 to 1440, `maxUsd` 0.01 to 100, `maxSteps` 1 to 1000; the bridge
  refuses to start with a value outside them and tells you which one. Time spent waiting for your answer counts
  toward `maxMinutes`.

`~/clickwhisper/secrets.env` holds `TELEGRAM_BOT_TOKEN=...` and nothing else. API keys are not stored by the
bridge; they live in the extension's settings.

After editing either file by hand, restart the bridge:

```sh
launchctl kickstart -k gui/$(id -u)/com.clickwhisper.bridge
```

Cost is counted only for Anthropic models, with the price table in `extension/src/extension/anthropic-prices.ts`
(check it against Anthropic's pricing page; an unknown Claude model is charged at the most expensive row). For other
providers the bot shows tokens instead of dollars, and `maxUsd` does not apply: use `maxMinutes` or `maxSteps`.

## Limitations and roadmap

Be aware of these:

- **Young.** The full chain (Telegram, bridge, Chrome, real sites) has run on one Mac: site, submit, download,
  password and card checks behaved as described. It has not been used widely yet; expect rough edges.
- **macOS and Chrome only.** The install script, paths and LaunchAgent are macOS specific. The native host is
  registered for Google Chrome, not Edge or Chromium.
- **One person, one task at a time.**
- **The agent cannot ask you a question.** If it wants to ask something in the middle of a task, the task ends and
  you get the question as a step. Send a new, clearer task.
- **A crash can repeat a message.** Telegram's update offset is kept in memory, so if the bridge crashes while it
  handles a message, that message may start a task again after the restart. Anything consequential still asks.
- **A redirect to another site stops the task.** If a page you allowed sends the agent on to another host (for
  example a login that redirects), the step can be refused instead of asked about. Send the task with the final site.
- **A service worker restart stops the task.** Chrome sometimes restarts the extension's worker. The task is left
  "interrupted" and the bridge tells you the connection dropped.

Planned:

- Discord as a second chat app.
- Answering the agent's questions from the chat.
- Keeping Telegram's update offset on disk.

## FAQ

**Does the agent see my passwords?**
In a separate Chrome profile (recommended) it sees only what you log into there. In your everyday profile it can
reach every account you are signed in to. Either way, password, card and one-time-code
fields are masked from the model, and it will not type into them.

**Can a web page trick it into buying something?**
Payments are refused outright, and every detected submit or send waits for your Yes. Detection is not perfect (see
above), which is why the profile and the allowlist matter.

**Why Telegram?**
It has a simple bot API, works on every phone, and lets the bridge use long polling, so nothing on your Mac has to
listen for incoming connections.

**Which models work?**
Every provider the extension supports, from Telegram and from the side panel: Anthropic, OpenAI, Google Gemini,
OpenRouter, Amazon Bedrock, any OpenAI-compatible server and local models (Ollama, LM Studio). Telegram tasks use the
model chosen in the extension unless you pick another with `/model`. The dollar cost is shown only for Anthropic
models; for the others you see the tokens.

**What does it cost?**
The software is free. You pay your model provider for the tokens (our tests with Claude Sonnet cost about 5 cents
a task). There is no limit per task unless you set one.

**Linux or Windows?**
Not now. The extension would work; the bridge's install script and paths would need porting.

## Development

```sh
cd bridge && node --test test/*.test.mjs
cd extension && corepack pnpm install && corepack pnpm lint && corepack pnpm type-check && corepack pnpm test && corepack pnpm build
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Credits

The extension is based on [Nanobrowser](https://github.com/nanobrowser/nanobrowser) (Apache-2.0) by its authors and
contributors. This project is not affiliated with or endorsed by them. See [NOTICE](NOTICE).

## License

[Apache-2.0](LICENSE). Copyright 2026 Clickwhisper contributors; code from the original project stays under its
authors' copyright.
