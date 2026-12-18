export function conversationName(c, self) {
  return c.kind === 'group'
    ? c.name
    : c.members.find((m) => m.id !== self)?.name || 'Direct message';
}

export function preview(m) {
  if (!m) return 'Start a conversation';
  return m.kind === 'file' ? m.attachment.name : (m.kind === 'action' ? 'Action · ' : '') + m.text;
}

export function mergeMessages(current, incoming) {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const next of incoming) {
    const old = byId.get(next.id);
    byId.set(
      next.id,
      old
        ? {
            ...old,
            ...next,
            deliveredBy: [...new Set([...(old.deliveredBy || []), ...(next.deliveredBy || [])])],
            readBy: [...new Set([...(old.readBy || []), ...(next.readBy || [])])],
            ...(old.action?.status === 'resolved' && { action: old.action }),
          }
        : next,
    );
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function sortConversations(items) {
  return [...items].sort(
    (a, b) =>
      new Date(b.latest?.createdAt || b.created_at) - new Date(a.latest?.createdAt || a.created_at),
  );
}
export function timeLabel(date) {
  return new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
export function dayLabel(date) {
  return new Date(date).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
}
export function fileSize(bytes) {
  return bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`;
}
