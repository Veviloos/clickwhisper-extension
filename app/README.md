# Clickwhisper for Mac (early)

A desktop app for Clickwhisper: Electron, React and TypeScript, in the logo's colours with light and dark themes.

**State:** a first version. It has the chat window, a sidebar with past chats (search, rename, delete), a model picker
and Settings (name, theme, default model, API key, delete chats). Without an API key it gives sample replies; with an
Anthropic key it gives real answers. The key is kept encrypted with macOS's safe storage.

Not there yet: controlling the Mac with Allow prompts, the link to the Chrome extension and the bridge, streaming and
formatted answers, attachments, projects, memory, connectors, Telegram. The app is not packaged yet; macOS shows it as
"Electron".

The first version was generated with [Craft Anything](https://github.com/storytold/craft-anything) in clean-room mode:
it was given a written description only. No code, text or graphics from other apps were used.

## Run it

```sh
cd app
npm ci
npm run build
npx electron .
```

`npm run build` runs the unit test (`src/history.test.mts`), type-checks and builds into `dist/` and `dist-electron/`.
