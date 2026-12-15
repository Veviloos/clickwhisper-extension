export type Msg = { role: 'user' | 'assistant'; text: string; at: number; demo?: boolean; error?: boolean };
export type Chat = { id: string; title: string; model: string; createdAt: number; updatedAt: number; messages: Msg[] };
export type Theme = 'system' | 'light' | 'dark';
export type Settings = { name: string; theme: Theme; defaultModel: string };

declare global {
  interface Window {
    api: {
      load(): Promise<{ chats: Chat[]; settings: Partial<Settings>; hasKey: boolean; screenshot: boolean }>;
      saveChats(chats: Chat[]): Promise<void>;
      saveSettings(settings: Settings): Promise<void>;
      setKey(key: string | null): Promise<boolean>;
      reply(req: { model: string; messages: { role: Msg['role']; content: string }[] }): Promise<{ text?: string; demo?: boolean; error?: string }>;
    };
  }
}
