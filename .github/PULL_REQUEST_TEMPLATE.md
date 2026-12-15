## What this changes

<!-- One or two sentences. Link the issue if there is one. -->

## Why

## How it was tested

<!-- Which checks you ran, and anything you tried by hand on a Mac, in Chrome or with Telegram. -->

## Checklist

- [ ] `node --test test/*.test.mjs` passes in `bridge/` (if the bridge changed)
- [ ] `prettier --check`, `lint`, `type-check`, `test` and `build` pass in `extension/` (if the extension changed)
- [ ] New logic has a test
- [ ] No tokens, keys, personal IDs or local paths in the diff
- [ ] If this weakens a safety rule, the reason is explained above
- [ ] `docs/protocol.md`, the README or `CHANGELOG.md` updated if needed
