import { BrowserWindow, dialog, ipcMain } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { dangerous, DIFF_MARK, editText, firstWord, lineDiff, noAskInEdits, listFiles, readText, rel, rememberable, resolveInside, runCommand, searchFiles } from './code-lib';
import { fail, ok, type Ctx, type ToolDef, type ToolResult } from './types';

/* The renderer's "choose a folder" button for a chat. */
ipcMain.handle('code:pickFolder', async (e) => {
  const opts: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'] };
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? null : r.filePaths[0] ?? null;
});

/* "Add instructions" under a new session, like Claude: the folder's CLAUDE.md, read and saved by the person. */
const isDir = async (f: unknown) => typeof f === 'string' && path.isAbsolute(f) && (await fs.stat(f).catch(() => null))?.isDirectory() === true;
ipcMain.handle('code:readInstructions', async (_e, folder: unknown) => {
  if (!(await isDir(folder))) return null;
  return fs.readFile(path.join(folder as string, 'CLAUDE.md'), 'utf8').catch(() => '');
});
ipcMain.handle('code:writeInstructions', async (_e, folder: unknown, text: unknown) => {
  if (!(await isDir(folder)) || typeof text !== 'string' || text.length > 200_000) throw new Error('Could not save the instructions.');
  await fs.writeFile(path.join(folder as string, 'CLAUDE.md'), text);
});

/* What the person allowed with "always", per chat. */
const allowed = new Map<string, { edit: boolean; words: Set<string> }>();
const perms = (chatId: string) => {
  let p = allowed.get(chatId);
  if (!p) allowed.set(chatId, p = { edit: false, words: new Set() });
  return p;
};
const SAID_NO = 'The person said no. Ask what they want instead.';

/** Wraps a tool body: needs a folder, turns thrown errors into a failed result. */
const inFolder = (f: (a: any, ctx: Ctx, root: string) => Promise<ToolResult>) => async (a: any, ctx: Ctx) => {
  if (!ctx.folder) return fail('No folder is chosen for this chat.');
  try { return await f(a ?? {}, ctx, ctx.folder); } catch (err: any) { return fail(err?.message ?? String(err)); }
};

/** Asks before a change, showing it as a diff like Claude Code; in "accept edits" mode it goes ahead. */
async function mayEdit(ctx: Ctx, root: string, shown: string, diff: string) {
  const p = perms(ctx.chatId);
  // Like Claude Code: only Manual asks before edits inside the folder.
  if (p.edit || ctx.mode !== 'ask') return true;
  const a = await ctx.ask({ title: { t: 'Allow Clickwhisper to edit files in {name}?', name: path.basename(root) }, text: `${DIFF_MARK}${shown}\n${diff}`, always: { t: 'Always in this chat' } });
  if (a === 'always') p.edit = true;
  return a !== 'deny';
}
/** Writing tools are off in plan mode: the model reads and plans until the person approves. */
const canWrite = (c: { folder?: string; mode: string }) => !!c.folder && c.mode !== 'plan';

const base = (a: any) => path.basename(String(a?.path ?? '')) || '…';
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export const codeTools: ToolDef[] = [{
  name: 'list_files',
  description: 'List files and folders in the chat\'s folder (folders end in /). Skips node_modules and .git.',
  schema: { type: 'object', properties: {
    path: { type: 'string', description: 'Folder to list, relative to the chat\'s folder. Default: the folder itself.' },
    depth: { type: 'number', description: 'How many levels deep (default 2, max 10).' },
  } },
  title: () => ({ t: 'List files' }),
  detail: (a) => str(a?.path) || '.',
  note: 'This chat has a working folder the person picked with the Code button; call it by its own name (given below), not "Code". Work on its files with list_files, read_file, search, '
    + 'edit_file, write_file and run_command. Paths are relative to that folder and cannot leave it. Start with list_files to see '
    + 'what is there, read a file before you edit it, prefer edit_file for small changes, and run the project\'s tests after changes. '
    + 'For work with several steps, keep a todo list with todo_write and update it as you go. To look through a big codebase, '
    + 'hand separate questions to agent helpers (several at once if they are independent). '
    + 'The person approves edits and commands.',
  available: (c) => !!c.folder,
  run: inFolder(async (a, ctx, root) => {
    const dir = await resolveInside(root, str(a.path));
    const items = await listFiles(dir, Number(a.depth) || 2);
    ctx.step(`${items.length} entries`);
    return ok(`Folder: ${dir}\n${items.join('\n') || '(empty)'}`);
  }),
}, {
  name: 'read_file',
  description: 'Read a text file in the chat\'s folder, with line numbers. Long files: read on with offset and limit.',
  schema: { type: 'object', properties: {
    path: { type: 'string' },
    offset: { type: 'number', description: 'First line, from 1.' },
    limit: { type: 'number', description: 'How many lines (default 2000).' },
  }, required: ['path'] },
  title: (a) => ({ t: 'Read {name}', name: base(a) }),
  detail: (a) => str(a?.path),
  available: (c) => !!c.folder,
  run: inFolder(async (a, _ctx, root) => ok(await readText(await resolveInside(root, str(a.path)), Number(a.offset) || 1, Number(a.limit) || 2000))),
}, {
  name: 'write_file',
  description: 'Create or replace a file in the chat\'s folder with the given content (creates missing folders). For small changes to an existing file use edit_file.',
  schema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
  title: (a) => ({ t: 'Write {name}', name: base(a) }),
  detail: (a) => str(a?.path),
  available: canWrite,
  run: inFolder(async (a, ctx, root) => {
    if (typeof a.content !== 'string') return fail('write_file needs content.');
    const file = await resolveInside(root, str(a.path));
    const shown = await rel(root, file);
    const existed = await fs.stat(file).then((s) => { if (!s.isFile()) throw new Error('That is not a file.'); return true; }, (e) => { if (e.code === 'ENOENT') return false; throw e; });
    const before = existed ? await fs.readFile(file, 'utf8') : '';
    const diff = lineDiff(before, a.content);
    if (!(await mayEdit(ctx, root, shown, diff))) return fail(SAID_NO);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, a.content);
    const lines = a.content ? a.content.split('\n').length : 0;
    ctx.step(`${DIFF_MARK}${shown}\n${diff}`);
    ctx.step(`${existed ? 'Replaced' : 'Created'} ${shown} (${lines} lines)`);
    return ok(`${existed ? 'Replaced' : 'Created'} ${shown}.`);
  }),
}, {
  name: 'edit_file',
  description: 'Replace exact text in a file in the chat\'s folder. old_text must match exactly once (copy it from read_file, without line numbers), unless replace_all is true.',
  schema: { type: 'object', properties: {
    path: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' },
    replace_all: { type: 'boolean', description: 'Replace every match.' },
  }, required: ['path', 'old_text', 'new_text'] },
  title: (a) => ({ t: 'Edit {name}', name: base(a) }),
  detail: (a) => str(a?.path),
  available: canWrite,
  run: inFolder(async (a, ctx, root) => {
    const file = await resolveInside(root, str(a.path));
    const shown = await rel(root, file);
    const before = await fs.readFile(file, 'utf8');
    const r = editText(before, str(a.old_text), str(a.new_text), a.replace_all === true); // check before asking
    const diff = lineDiff(before, r.text);
    if (!(await mayEdit(ctx, root, shown, diff))) return fail(SAID_NO);
    if ((await fs.readFile(file, 'utf8')) !== before) return fail('The file changed while waiting. Read it again.');
    await fs.writeFile(file, r.text);
    ctx.step(`${DIFF_MARK}${shown}\n${diff}`);
    ctx.step(`Edited ${shown} (+${r.added} −${r.removed})`);
    return ok(`Edited ${shown}: ${r.count} ${r.count === 1 ? 'place' : 'places'}.`);
  }),
}, {
  name: 'search',
  description: 'Search text files in the chat\'s folder for a regular expression (JavaScript syntax), line by line. Skips node_modules, .git and binary files.',
  schema: { type: 'object', properties: {
    pattern: { type: 'string' },
    path: { type: 'string', description: 'Folder or file to search, relative to the chat\'s folder. Default: all of it.' },
  }, required: ['pattern'] },
  title: () => ({ t: 'Search files' }),
  detail: (a) => str(a?.pattern),
  available: (c) => !!c.folder,
  run: inFolder(async (a, ctx, root) => {
    if (!str(a.pattern)) return fail('search needs a pattern.');
    const hits = await searchFiles(root, await resolveInside(root, str(a.path)), str(a.pattern));
    ctx.step(`${hits.length} matches`);
    return ok(hits.join('\n') || 'No matches.');
  }),
}, {
  name: 'run_command',
  description: 'Run a shell command (zsh) in the chat\'s folder, e.g. "npm test" or "git status". The person approves it first. '
    + 'Returns the exit code and the end of the output. Default timeout 120 s, max 600. Nothing is typed into it, so avoid commands that wait for input.',
  schema: { type: 'object', properties: {
    command: { type: 'string' },
    timeout_s: { type: 'number', description: 'Seconds before it is stopped (default 120, max 600).' },
  }, required: ['command'] },
  title: () => ({ t: 'Run command' }),
  detail: (a) => str(a?.command),
  available: canWrite,
  run: inFolder(async (a, ctx, root) => {
    const command = str(a.command).trim();
    if (!command) return fail('run_command needs a command.');
    const p = perms(ctx.chatId);
    const word = firstWord(command);
    // Like Claude Code: Bypass runs commands without asking, Accept edits runs read-only and file commands,
    // Auto asks only when a quick check finds the command not clearly fine. Dangerous ones always ask.
    const skip = !dangerous(command) && (ctx.mode === 'bypass' || (ctx.mode === 'edits' && noAskInEdits(command))
      || (ctx.mode === 'auto' && await ctx.judge(`Run this shell command in the project folder: ${command}`)));
    if (!skip && !(rememberable(command) && p.words.has(word))) {
      const ans = await ctx.ask({
        title: { t: 'Run this command?' }, text: command,
        ...(rememberable(command) ? { always: { t: 'Always allow «{name}» commands in this chat', name: word } } : {}),
      });
      if (ans === 'deny') return fail(SAID_NO);
      if (ans === 'always' && rememberable(command) && !dangerous(command)) p.words.add(word);
    }
    const secs = Math.min(600, Math.max(1, Number(a.timeout_s) || 120));
    const r = await runCommand(command, { cwd: await fs.realpath(root), timeoutMs: secs * 1000, signal: ctx.signal });
    const how = r.stopped ? 'stopped' : r.timedOut ? `timed out after ${secs} s` : `exit ${r.code}`;
    ctx.step(`Ran ${command.length > 60 ? command.slice(0, 60) + '…' : command} → ${how}`);
    const text = `${r.stopped ? 'Stopped.' : r.timedOut ? `Timed out after ${secs} s and was stopped.` : `Exit code: ${r.code}`}\n${r.out || '(no output)'}`;
    return { ok: !r.stopped && !r.timedOut && r.code === 0, text };
  }),
}, {
  name: 'todo_write',
  description: 'Keep the task list the person sees for this reply (like Claude Code\'s todos): give the whole list each time, '
    + 'with one task in_progress at a time and finished ones completed. Use it for work with 3 or more steps.',
  schema: { type: 'object', properties: {
    todos: { type: 'array', items: { type: 'object', properties: {
      content: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
    }, required: ['content', 'status'] } },
  }, required: ['todos'] },
  title: () => ({ t: 'Update tasks' }),
  quiet: true,
  available: (c) => !!c.folder,
  run: async (a, ctx) => {
    const todos = (Array.isArray(a?.todos) ? a.todos : []).slice(0, 50).map((x: any) => ({
      content: str(x?.content).slice(0, 300), status: ['pending', 'in_progress', 'completed'].includes(x?.status) ? x.status : 'pending',
    })).filter((x: { content: string }) => x.content);
    ctx.send({ todos });
    return ok(`Task list updated (${todos.filter((x: { status: string }) => x.status === 'completed').length}/${todos.length} done).`);
  },
}, {
  name: 'agent',
  description: 'Hand one self-contained research task to a helper agent with read-only tools (list, read, search files, skills, '
    + 'web search). It works on its own and returns a report. Call several in the same turn to run them at the same time. '
    + 'Give it everything it needs in prompt: it cannot see this chat.',
  schema: { type: 'object', properties: {
    description: { type: 'string', description: 'A few words for the person, e.g. "Find the login code".' },
    prompt: { type: 'string', description: 'The full task for the helper.' },
  }, required: ['description', 'prompt'] },
  title: (a) => ({ t: 'Agent: {name}', name: str(a?.description).slice(0, 60) || '…' }),
  detail: (a) => str(a?.description),
  available: (c) => !!c.folder,
  run: async (a, ctx) => {
    const task = str(a?.prompt).trim();
    if (!task) return fail('agent needs a prompt.');
    const report = await ctx.subagent(task);
    return report.trim() ? ok(report) : fail('The helper returned nothing.');
  },
}, {
  name: 'exit_plan_mode',
  description: 'Plan mode only: when your research is done, give the person your plan (markdown, concrete steps and files) to approve. '
    + 'Approved → you may change files; otherwise keep planning with what they say.',
  schema: { type: 'object', properties: { plan: { type: 'string' } }, required: ['plan'] },
  title: () => ({ t: 'Plan' }),
  note: 'Plan mode is on for this chat: you may only read and search (and use agent helpers). Do not try to change files or run commands. '
    + 'Research what is needed, then call exit_plan_mode with your plan and wait for the person\'s approval.',
  available: (c) => !!c.folder && c.mode === 'plan',
  run: async (a, ctx) => {
    const plan = str(a?.plan).trim();
    if (!plan) return fail('exit_plan_mode needs the plan.');
    const ans = await ctx.ask({ title: { t: 'Carry out this plan?' }, text: plan, always: { t: 'Yes, and accept edits automatically' } });
    if (ans === 'deny') return fail('The person wants to keep planning. Ask what to change, and stay in plan mode.');
    ctx.setMode(ans === 'always' ? 'edits' : 'ask');
    return ok('Plan approved. Carry it out now.');
  },
}];
