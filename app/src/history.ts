const DAY = 864e5;

/** Groups chats by last activity, newest first, dropping empty groups. */
export function groupChats<T extends { updatedAt: number }>(chats: T[], now = Date.now()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  const today = d.getTime();
  const buckets: [string, number][] = [
    ['Today', today], ['Yesterday', today - DAY], ['Previous 7 days', today - 7 * DAY],
    ['Previous 30 days', today - 30 * DAY], ['Older', -Infinity],
  ];
  const groups = buckets.map(([label]) => ({ label, items: [] as T[] }));
  for (const c of [...chats].sort((a, b) => b.updatedAt - a.updatedAt)) {
    groups[buckets.findIndex(([, start]) => c.updatedAt >= start)].items.push(c);
  }
  return groups.filter((g) => g.items.length);
}

export function titleFrom(text: string) {
  const t = text.trim().replace(/\s+/g, ' ');
  return t.length > 42 ? t.slice(0, 40).trimEnd() + '…' : t || 'New chat';
}
