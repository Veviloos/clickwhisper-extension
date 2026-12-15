<!-- Copyright 2026 Clickwhisper contributors. SPDX-License-Identifier: Apache-2.0 -->

# Installing the extension (Clickwhisper)

The bridge and its install script live in `../bridge`. This page covers the extension.

## 1. Build

Requirements: Node 24 and pnpm 10.34.7 (`corepack` picks the pinned pnpm).

```sh
corepack pnpm install
corepack pnpm build          # writes dist/
```

Checks: `corepack pnpm test`, `corepack pnpm lint`, `corepack pnpm type-check`.

## 2. A fixed extension ID (`key`)

Native messaging allows only the extension IDs listed in the host's manifest (`allowed_origins`), so the ID must not
change. Chrome derives an unpacked extension's ID from the `key` field of its `manifest.json`.

**If you ran the bridge's `install.sh`, it has already made the key pair**: build with its public key and skip the
`openssl` commands below, or the extension gets a different ID than the one in the host's manifest and the bridge
never connects:

```sh
CLICKWHISPER_EXTENSION_KEY="$(cat ~/clickwhisper/extension-manifest-key.txt)" corepack pnpm build
```

The ID must then equal `~/clickwhisper/extension-id.txt`.

Without the bridge's script, make a key pair **once** and keep the private key outside the repository (it is never
needed by Chrome for an unpacked extension, and must never be committed; `.gitignore` excludes `*.pem`):

```sh
openssl genrsa -out extension-private.pem 2048
# The public key, base64 DER on one line: this is the manifest's "key".
openssl rsa -in extension-private.pem -pubout -outform DER | base64 | tr -d '\n' > extension-key.txt
# The extension ID: the first 32 hex digits of the SHA-256 of the DER key, with 0-f written as a-p.
openssl rsa -in extension-private.pem -pubout -outform DER | shasum -a 256 | head -c 32 | tr '0-9a-f' 'a-p'
```

Then either build with the key:

```sh
CLICKWHISPER_EXTENSION_KEY="$(cat extension-key.txt)" corepack pnpm build
```

or add `"key": "<contents of extension-key.txt>"` to `dist/manifest.json` after a normal build. Use the printed ID in
the native messaging host manifest:
`~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.clickwhisper.bridge.json`, with
`"allowed_origins": ["chrome-extension://<ID>/"]`.

## 3. Load it in the agent's Chrome profile

1. Recommended: a separate Chrome profile for the agent only. Your everyday profile also works, but then the agent can act in every account it is signed in to.
2. `chrome://extensions` → Developer mode → **Load unpacked** → choose `dist/`.
3. Check that the ID shown is the one computed above.
4. Leave **Allow access to file URLs** off. The extension does not ask for it and needs no `file://` access.
5. Chrome settings → Downloads: keep the location at `~/Downloads` (the default) and "Ask where to save each file" off.
   During a bridge task each download waits for the owner's Yes and is saved in `~/Downloads/clickwhisper`.

## 4. Settings inside the extension

1. Settings → Providers: add **Anthropic** with the API key meant for this agent only, and add the models you want
   (for example a Haiku, a Sonnet and an Opus model). A task's `model` of `haiku`, `sonnet` or `opus` picks the first
   configured model of that family; an exact model name also works.
2. Allow the extension's optional permissions when Settings or the side panel offers them. **Downloads is required**
   for bridge tasks: without it every task is refused, because downloads could not be held for approval.
3. Telemetry is removed in this fork; the "Data" switches are off and send nothing either way.

## 5. Prices

The cost limit (`maxUsd`) uses the table in `src/extension/anthropic-prices.ts`. Check it against Anthropic's pricing
page before relying on it; unknown models are charged at the most expensive row.
