<!-- Modified by Clickwhisper contributors, 2026: rewritten for this fork. The original policy described Nanobrowser's analytics, which this fork removed. -->

# Privacy

Clickwhisper has no server and no account. We (the people who write it) receive nothing from it: no analytics, no
crash reports, no uninstall survey. The analytics code inherited from Nanobrowser has no destination and makes no
request, and both switches under Settings → Data are off and do nothing either way.

## What stays on your computer

- Conversations, attachments, shortcuts, custom instructions, site settings and other settings, in the browser.
- API keys, in the browser. Each key goes only to its own provider. Keys are never exported or logged.
- The values of password, payment-card and one-time-code fields are hidden from the model.
- The bridge's config, Telegram token and logs, in `~/clickwhisper` (files `0600`).

## What leaves your computer

- **To the model provider you set up** (for bridge tasks, Anthropic): your task text, the content of the pages the
  agent works in, and screenshots of them for models that can see images.
- **To the voice provider** (OpenAI or Google), only if you turn on voice input in the side panel: the recording.
- **To the sites the agent opens**, like any browsing.
- **To Telegram**, through your own bot: task progress, approval questions, a final screenshot, costs, results and
  the files you approved for download. Telegram stores bot messages like any other chat.

Between the extension and the bridge nothing goes over the network: they talk through Chrome native messaging and a
Unix socket. Downloaded files are reported by name only, never by path.

How the providers and Telegram handle your data is up to their own policies.

## Removing it

Remove the extension in `chrome://extensions` to delete its local data. `bridge/uninstall.sh` moves the bridge's files,
including `~/clickwhisper`, to the Trash.

## Changes

Changes to this page are made in the repository: https://github.com/Veviloos/clickwhisper-extension
