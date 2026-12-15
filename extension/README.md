<!-- Modified by Clickwhisper contributors, 2026: replaced the original README with this fork's own page. -->

# Clickwhisper extension

> **This is a modified fork of [Nanobrowser](https://github.com/nanobrowser/nanobrowser)** (Apache-2.0). It is not
> affiliated with or endorsed by the Nanobrowser project. The project name is set in one place, `project.config.ts`.
> See `NOTICE` and `LICENSE`.

This folder is the Chrome extension half of Clickwhisper. It runs Nanobrowser's agent in a dedicated Chrome profile
and takes tasks from the bridge (`../bridge`), which talks to your private Telegram bot. The browser control layer
(`chrome.debugger` + Puppeteer) and the agent are Nanobrowser's; the side panel works as before.

## What changed compared to Nanobrowser

- **Telemetry removed.** No PostHog destination is compiled in and the sending function does nothing; both analytics
  switches default to off; the uninstall survey page (Google Forms) is no longer set. The extension contacts only the
  model provider you configure and the pages the agent opens. (`src/extension/analytics.ts`, `src/extension/index.ts`,
  `src/store/settings.ts`)
- **External channel.** The service worker connects to the native messaging host `com.clickwhisper.bridge`
  (`src/extension/native-channel.ts`, permission `nativeMessaging`). It accepts `task`, `stop`, `status_request`,
  `approval`, `config` and `ping`, and sends `hello`, `started`, `step`, `approval_request`, `forbidden`,
  `screenshot`, `file`, `cost`, `result`, `status`, `error` and `pong`. A task runs as a normal conversation of the
  same agent the side panel uses.
- **Stricter rules for tasks from the bridge** (`src/extension/run-manager.ts`, `src/extension/external-policy.ts`):
  every detected write (submit, send, delete, upload) and every download asks the bridge first, whatever the site rules
  or the mode say; payments, passwords, one-time codes and access grants are never done (`forbidden`); the agent may
  load only the task's allowlist, and any other site asks first; per-task limits on minutes, cost (USD, computed from
  token usage with the table in `src/extension/anthropic-prices.ts`) and steps; `stop` aborts the run at once.
- **More vocabulary for the write classifier**: Greek and German words for send, submit, save, upload, delete, pay
  and grant (`src/browser-control/core/interaction/classify.ts`).
- **Own name, colours, icons and links.** The UI says Clickwhisper in the logo's colours, the icons and logo are ours, links point to this repository,
  and the card that asked for a Chrome Web Store rating is gone (this fork is not in any store).
- **Fixed extension ID**: the manifest gets a `key` when `CLICKWHISPER_EXTENSION_KEY` is set at build time
  (see `README_INSTALL.md`).

## Build

Node 24 and pnpm 10.34.7 (`corepack pnpm`):

```sh
corepack pnpm install
corepack pnpm build        # writes dist/, load it unpacked in Chrome
corepack pnpm test         # also: lint, type-check
```

Install steps, the fixed extension ID and the settings are in `README_INSTALL.md`. The project overview, the safety
model and the known limits are in the [main README](../README.md).

The icons and the logo are this project's own. Their sources live in `../assets/brand/`, and
`../assets/brand/build-extension-assets.sh` writes the PNG files in `public/` from them.

`AGENTS.md` is the original project's guide for coding assistants. Most of it still holds for the code here; where it
talks about analytics, the rating card or the release process, it describes Nanobrowser, not this fork.
