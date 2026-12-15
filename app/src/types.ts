export type Attachment = { name: string; kind: 'image' | 'text'; mime: string; data: string };
/** error: why the reply failed (older versions stored `true` with the message in text). */
export type Msg = { role: 'user' | 'assistant'; text: string; at: number; attachments?: Attachment[]; streaming?: boolean; stopped?: boolean; error?: string | boolean; tools?: ToolRun[]; cites?: Cite[] };
/** Sources backing the text just before `at` (an offset in the reply's text), shown as a chip there. */
export type Cite = { at: number; sources: Source[] };
export type Source = { url: string; title: string };
/** A Chrome task inside a reply. at: where in the reply's text it happened. */
export type ToolRun = {
  id: string; task: string; at: number; steps: string[]; kind?: 'search';
  ask?: { tok: string; text: string; host: string }; done?: { ok: boolean; text: string; links?: Source[] };
};
export type ToolEvent = { id: string; start?: string; kind?: 'search'; step?: string; ask?: ToolRun['ask']; answered?: { tok: string; approved: boolean; timedOut: boolean }; done?: ToolRun['done'] };
/** model is "provider:modelId", e.g. "openai:gpt-5" or "demo:sample". */
export type Chat = { id: string; title: string; model: string; createdAt: number; updatedAt: number; messages: Msg[]; projectId?: string };
export type Project = { id: string; name: string; instructions: string; files: { name: string; text: string }[]; createdAt: number; updatedAt: number };
export type Theme = 'system' | 'light' | 'dark';
export type Settings = { name: string; theme: Theme; defaultModel: string; language: 'en' | 'el' };
export type Model = { provider: string; id: string; name: string };
export type Provider = { id: string; name: string; base: string; needsKey: boolean; needsUrl: boolean; url: string; hasKey: boolean; configured: boolean };
export type ChatEvent = { text?: string; done?: boolean; stopped?: boolean; error?: string; tool?: ToolEvent; cite?: Source[] };

declare global {
  interface Window {
    api: {
      load(): Promise<{ chats: Chat[]; projects: Project[]; settings: Partial<Settings>; screenshot: boolean }>;
      save(key: 'chats' | 'projects' | 'settings', value: unknown): Promise<void>;
      providers(): Promise<Provider[]>;
      setProvider(id: string, patch: { key?: string | null; url?: string | null }): Promise<void>;
      models(): Promise<{ models: Model[]; errors: Record<string, string> }>;
      start(reqId: string, req: { model: string; system: string; turns: { role: Msg['role']; content: string; attachments?: Attachment[] }[] }): Promise<void>;
      stop(reqId: string): Promise<void>;
      approve(tok: string, approved: boolean, always: boolean): Promise<void>;
      onChatEvent(cb: (reqId: string, ev: ChatEvent) => void): () => void;
    };
  }
}
