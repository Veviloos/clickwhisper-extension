export type Attachment = { name: string; kind: 'image' | 'text'; mime: string; data: string };
/** error: why the reply failed (older versions stored `true` with the message in text). */
export type Msg = { role: 'user' | 'assistant'; text: string; at: number; attachments?: Attachment[]; streaming?: boolean; stopped?: boolean; error?: string | boolean; tools?: ToolRun[]; cites?: Cite[]; todos?: Todo[] };
export type Todo = { content: string; status: 'pending' | 'in_progress' | 'completed' };
/** Like Claude Code: ask before edits, accept edits, or plan first. */
export type Mode = 'auto' | 'ask' | 'edits' | 'plan' | 'bypass';
/** Sources backing the text just before `at` (an offset in the reply's text), shown as a chip there. */
export type Cite = { at: number; sources: Source[] };
export type Source = { url: string; title: string };
/** A Chrome task inside a reply. at: where in the reply's text it happened. */
/** A text to translate in the window: t is the English text (may hold {name}). */
export type Label = { t: string; name?: string };
export type Artifact = { id: string; title: string; type: 'html' | 'markdown' | 'svg' | 'code' | 'mermaid'; language?: string; content: string };
/** A tool used inside a reply (Chrome, search, the Mac, code, a connector…) or an artifact. at: where in the reply's text it happened. */
export type ToolRun = {
  id: string; task: string; at: number; steps: string[]; kind?: 'search' | 'artifact'; title?: Label;
  /** Shown as one block for several uses in a row (built for display, not stored), with every run's title. */
  group?: boolean; titles?: Label[];
  /** When it started (ms), for the time shown while it runs. */
  t0?: number;
  ask?: { tok: string; title: Label; text: string; always?: Label };
  done?: { ok: boolean; text: string; links?: Source[] };
  artifact?: Artifact;
};
export type ToolEvent = {
  id: string; start?: string; kind?: 'search'; title?: Label; step?: string; ask?: ToolRun['ask'];
  answered?: { tok: string; answer: 'once' | 'always' | 'deny'; timedOut: boolean }; done?: ToolRun['done'];
};
/** model is "provider:modelId", e.g. "openai:gpt-5" or "demo:sample". */
/** folder: the folder this chat works in (Code), chosen by the person. */
export type Chat = { id: string; title: string; model: string; createdAt: number; updatedAt: number; messages: Msg[]; projectId?: string; folder?: string; mode?: Mode; pinned?: boolean;
  /** Incognito (the phone's ghost button): not saved, not synced, no memory. */
  incognito?: boolean;
  /** Picked on the phone (Devices): the Mac that answers this chat. at = when the phone asked for an answer; started = the last one the Mac began. */
  remote?: { device: string; at?: number; started?: number;
    /** true: picked because the Mac was connected (picked again at each message); false: the person picked it, or picked the phone (device 'phone'). */
    auto?: boolean } };
export type Project = { id: string; name: string; instructions: string; files: { name: string; text: string }[]; createdAt: number; updatedAt: number; pinned?: boolean };
export type Theme = 'system' | 'light' | 'dark';
/** allowBypass: "Bypass permissions" may be chosen in Code (Settings → Code). trustedFolders: folders trusted for Code; folderModes: the mode last picked per folder. */
export type Settings = { name: string; theme: Theme; defaultModel: string; language: 'en' | 'el'; allowBypass?: boolean; trustedFolders?: string[]; folderModes?: Record<string, Mode>;
  /** Anthropic effort (low, medium, high); unset = the model's default. chatMode: the Chat permission mode new chats start in. */
  effort?: string; chatMode?: Mode;
  /** Research (+ → Research): many web searches and a full report, like the Claude app's. Kept on until turned off. */
  research?: boolean };
export type Model = { provider: string; id: string; name: string };
export type Provider = { id: string; name: string; base: string; needsKey: boolean; needsUrl: boolean; url: string; hasKey: boolean; configured: boolean };
export type ChatEvent = { text?: string; done?: boolean; stopped?: boolean; error?: string; tool?: ToolEvent; cite?: Source[]; artifact?: Artifact; todos?: Todo[]; mode?: Mode };

declare global {
  interface Window {
    api: {
      /** 'mac' (Electron) or 'android' (src/mobile/api.ts). */
      platform: 'mac' | 'android';
      load(): Promise<{ chats: Chat[]; projects: Project[]; settings: Partial<Settings>; screenshot: boolean }>;
      save(key: 'chats' | 'projects' | 'settings', value: unknown): Promise<void>;
      providers(): Promise<Provider[]>;
      setProvider(id: string, patch: { key?: string | null; url?: string | null }): Promise<void>;
      models(): Promise<{ models: Model[]; errors: Record<string, string> }>;
      start(reqId: string, req: { model: string; system: string; chatId: string; folder?: string; mode?: Mode; effort?: string; search?: boolean; research?: boolean; memory?: boolean; hint?: string; turns: { role: Msg['role']; content: string; attachments?: Attachment[] }[] }): Promise<void>;
      stop(reqId: string): Promise<void>;
      answer(tok: string, answer: 'once' | 'always' | 'deny'): Promise<void>;
      invoke(channel: string, ...args: unknown[]): Promise<any>;
      confirm(message: string, ok: string, cancel: string): boolean;
      onChatEvent(cb: (reqId: string, ev: ChatEvent) => void): () => void;
      onSync(cb: (channel: 'sync:changed' | 'sync:status', payload: any) => void): () => void;
    };
  }
}
