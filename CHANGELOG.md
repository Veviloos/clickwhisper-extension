# Changelog

All notable changes to this project are written down here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-15

The first public version.

### Added

- `bridge/`: a Node program that connects one private Telegram bot to the extension. Commands `/stop`, `/status`,
  `/model`, `/sites` and `/help`, Yes/No buttons for approvals, files only from `~/clickwhisper/downloads`, a
  LaunchAgent, and install and uninstall scripts for macOS.
- `extension/`: a fork of Nanobrowser 0.3.0 with a native messaging channel to the bridge and stricter rules for
  bridge tasks (every write and download asks, payments and passwords are refused, an allowlist of sites, limits on
  time, cost and steps).
- Greek and German words for the write classifier.
- The bridge checks the limits in `config.json` when it starts and names the wrong value.
- Our own icons and logo.

### Removed

- Nanobrowser's telemetry (PostHog), its uninstall survey and its store rating card.

The extension's `manifest.json` still says version 0.3.0, the Nanobrowser version it is based on.

[0.1.0]: https://github.com/Veviloos/clickwhisper/commits/main
