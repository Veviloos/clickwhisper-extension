# Clickwhisper for Mac (early)

A desktop app for Clickwhisper: Electron, React and TypeScript, in the logo's colours with light and dark themes.

**State (0.3.2):** chat window and sidebar with past chats; answers stream word by word with a Stop button and show
Markdown (bold, lists, tables, code with a copy button); attachments (images and text files, by paperclip or
drag-and-drop); Projects (name, custom instructions, files, used by their chats); providers in Settings: Anthropic,
OpenAI, Google Gemini, OpenRouter, any OpenAI-compatible server and Ollama, each with its own key kept encrypted with
macOS's safe storage, and a model picker with each provider's real models. Without a key it gives sample replies.
The model can use Chrome inside the chat through the bridge and the extension (tool `use_chrome`, see
`docs/protocol.md`): its steps show in a "Use Chrome" block and approvals as Allow / Always for this site / Deny.
With Anthropic models it searches the web first (Anthropic's web search tool, charged per search by Anthropic and
turned on in the Anthropic Console), and uses Chrome only when a task needs a real browser. Each source shows as a small
chip with the site's name right after the sentence it backs.
The interface is in English or Greek (Settings → General). Steps and approval questions from the bridge and the
extension stay in English.
`npm run package` builds `release/Clickwhisper-darwin-arm64/Clickwhisper.app` with its own icon. The app is not signed:
the first time, right-click it and choose Open.

Tested by its builder only against a local stand-in server, not with real keys. Attached images are stored in the chat
history, so many large images make that file big.

Not there yet: controlling the Mac with Allow prompts, memory, connectors, artifacts.

The app was generated with [Craft Anything](https://github.com/storytold/craft-anything) in clean-room mode:
it was given written descriptions only. No code, text or graphics from other apps were used.

## Run it

```sh
cd app
npm ci
npm run build
npx electron .        # or: npm run package
```

`npm run build` runs the unit tests (`src/history.test.mts`, `src/tools.test.mts`, `src/i18n.test.mts`, `electron/providers.test.mts`), makes the icon, type-checks and builds into `dist/` and `dist-electron/`.
