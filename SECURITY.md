# Security

Clickwhisper lets an AI agent click around in a browser on your Mac, steered from a chat app. A bug here can cost
someone money or data, so we take reports seriously.

## Reporting a problem

Please report it privately: open this repository's **Security** tab and choose **Report a vulnerability**. That
creates a GitHub Security Advisory that only the maintainers can see. Do not open a public issue for it.

Tell us what you found, how to reproduce it, and which version or commit you used. Leave out real API keys, bot
tokens and personal data; a fake value shows the problem just as well.

We are a small project. We will answer as soon as we can, usually within a week, and tell you what we plan to do.

If the problem is in code we took from Nanobrowser unchanged, please report it to them as well:
https://github.com/nanobrowser/nanobrowser/security/advisories/new

## What counts

Examples we want to hear about:

- Someone other than the owner can start tasks, press approval buttons or read results.
- A write, download, payment, password entry or access grant happens without the owner's Yes.
- The agent reaches a site that is not on the allowlist without asking.
- The bridge sends a file from outside `~/Downloads/clickwhisper` or without the owner's Yes, or the bot token or an API key ends up in a log,
  a message or the repository.
- Page content gets the bridge or the extension to run it as a command.

Known limits are listed in the README under "Safety model" and "Limitations and roadmap". For example, a write the
classifier does not recognise is a known limit, but a way to make every write skip the question is a bug.

## Supported versions

Only the latest commit on `main`. There are no maintained release branches yet.
