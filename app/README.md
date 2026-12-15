# Clickwhisper for Mac (early)

A desktop app for Clickwhisper: Electron, React and TypeScript, in the logo's colours with light and dark themes.

**State (0.2.0):** chat window and sidebar with past chats; answers stream word by word with a Stop button and show
Markdown (bold, lists, tables, code with a copy button); attachments (images and text files, by paperclip or
drag-and-drop); Projects (name, custom instructions, files, used by their chats); providers in Settings: Anthropic,
OpenAI, Google Gemini, OpenRouter, any OpenAI-compatible server and Ollama, each with its own key kept encrypted with
macOS's safe storage, and a model picker with each provider's real models. Without a key it gives sample replies.
`npm run package` builds `release/Clickwhisper-darwin-arm64/Clickwhisper.app` with its own icon. The app is not signed:
the first time, right-click it and choose Open.

Tested by its builder only against a local stand-in server, not with real keys. Attached images are stored in the chat
history, so many large images make that file big.

Not there yet: controlling the Mac with Allow prompts, the link to the Chrome extension and the bridge, memory,
connectors, Telegram.

The app was generated with [Craft Anything](https://github.com/storytold/craft-anything) in clean-room mode:
it was given written descriptions only. No code, text or graphics from other apps were used.

## Run it

```sh
cd app
npm ci
npm run build
npx electron .        # or: npm run package
```

`npm run build` runs the unit tests (`src/history.test.mts`, `electron/providers.test.mts`), makes the icon, type-checks and builds into `dist/` and `dist-electron/`.
