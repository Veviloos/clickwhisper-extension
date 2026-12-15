/** What every tool the model can use looks like. One file per tool family in electron/tools/. */

/** A text for the window, translated there: t is the English text (with {name}), name fills it in. */
export type Label = { t: string; name?: string };

export type ToolResult = {
  ok: boolean;
  /** What the model reads. */
  text: string;
  /** A picture the model sees too (e.g. a screenshot). Not stored in the chat. */
  image?: { mime: 'image/png' | 'image/jpeg'; data: string };
};

/** A permission question shown as a card in the chat. 'always' only when the question offers it. */
export type Answer = 'once' | 'always' | 'deny';
export type Ask = { title: Label; text?: string; always?: Label };

/** Permission modes, like Claude Code: auto (a check decides), ask = Manual, accept edits, plan (read only until approved), bypass. */
export type Mode = 'auto' | 'ask' | 'edits' | 'plan' | 'bypass';

export type Ctx = {
  chatId: string;
  mode: Mode;
  /** Changes the chat's mode (e.g. after a plan is approved); the window follows. */
  setMode(m: Mode): void;
  /** Auto mode: a quick check by the model whether an action is clearly fine for what the person asked. */
  judge(action: string): Promise<boolean>;
  /** Runs a helper agent with read-only tools on a task and returns its report. */
  subagent(task: string): Promise<string>;
  /** The folder this chat works in (Code), if any. Absolute and existing. */
  folder?: string;
  signal: AbortSignal;
  /** Adds a line under the tool's block in the chat. */
  step(text: string): void;
  /** Shows a permission card and waits for the person's answer (deny if the reply is stopped). */
  ask(q: Ask, cancel?: AbortSignal): Promise<Answer>;
  /** Sends an extra event to the window (e.g. an artifact). */
  send(ev: object): void;
};

export type ToolDef = {
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  /** Title of the tool's block in the chat, e.g. "Use Chrome". */
  title(args: any): Label;
  /** One line under the title, e.g. the task or the command. */
  detail?(args: any): string;
  /** Extra instructions for the system prompt while the tool is offered. */
  note?: string;
  /** Hidden from the chat when false (e.g. no folder chosen). Default: shown. */
  available?(ctx: { chatId: string; folder?: string; mode: Mode }): boolean;
  /** Run without a block in the chat (e.g. memory and artifacts show their own way). */
  quiet?: boolean;
  run(args: any, ctx: Ctx): Promise<ToolResult>;
};

export const ok = (text: string): ToolResult => ({ ok: true, text });
export const fail = (text: string): ToolResult => ({ ok: false, text });
