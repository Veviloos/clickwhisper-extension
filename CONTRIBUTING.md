# Contributing

Thanks for taking a look. Clickwhisper is small and young, so bug reports from real use are the most useful thing
right now, especially from anyone who has run the whole setup on a Mac.

## Before you start

- For anything bigger than a small fix, open an issue first and say what you want to change. It saves you from
  writing code we then argue about.
- Security problems go through a private advisory, not an issue. See [SECURITY.md](SECURITY.md).
- Be kind. We follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Layout

- `bridge/` is plain Node (22 or newer) with no npm dependencies. Please keep it that way.
- `extension/` is the Chrome extension: TypeScript, React, WXT, pnpm, Node 24. Its own guide for coding assistants,
  `extension/AGENTS.md`, explains the structure and the import rules.
- `docs/protocol.md` is the message format between the two. A change to it changes both sides in the same pull
  request.

## Checks

Run these before you open a pull request. CI runs the same ones.

```sh
cd bridge && node --test test/*.test.mjs

cd extension
corepack pnpm install
corepack pnpm exec prettier --check .
corepack pnpm lint
corepack pnpm type-check
corepack pnpm test
corepack pnpm build
```

New logic needs a test. A bug fix ideally comes with a test that fails without the fix.

## Rules of thumb

- One change per pull request. Small diffs get reviewed faster.
- The safety rules are the point of this project. A change that weakens one (fewer questions, a wider allowlist by
  default, a new way to send files) needs a clear reason in the pull request.
- No new dependencies without asking first. In the bridge, none at all.
- No telemetry, analytics or "phone home" of any kind.
- Never commit tokens, API keys, `config.json`, `secrets.env`, `*.pem` or logs. Use obviously fake values in tests.
- In files that came from the original project (see `NOTICE`), keep the first-line note "Modified by Clickwhisper contributors, 2026: ..."
  up to date when you change them. New files get an Apache-2.0 header.
- Commit messages: a short first line that says what changed, then why, in plain words.

## License

By contributing you agree that your work is licensed under [Apache-2.0](LICENSE), like the rest of the project.
