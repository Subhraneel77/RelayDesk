import { useCallback, useEffect, useRef, useState } from 'react';

const read = (key) => {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(data) ? data.filter((x) => x.clientId && x.conversationId && x.text) : [];
  } catch {
    return [];
  }
};

export function useOutbox(userId, socket, connected, accept) {
  const key = `relaydesk:outbox:${userId}`;
  const [queue, setQueue] = useState(() => read(key));
  const queueRef = useRef(queue);
  const busy = useRef(false);
  const alive = useRef(true);
  const commit = useCallback(
    (fn) => {
      const next = fn(queueRef.current);
      queueRef.current = next;
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {}
      if (alive.current) setQueue(next);
    },
    [key],
  );

  const flush = useCallback(async () => {
    if (busy.current || !socket?.connected || !alive.current) return;
    busy.current = true;
    try {
      while (socket.connected && alive.current) {
        const item = queueRef.current.find((x) => !x.error);
        if (!item) break;
        try {
          const { conversationId, clientId, text, kind } = item;
          const result = await socket
            .timeout(6000)
            .emitWithAck('message:send', { conversationId, clientId, text, kind });
          if (!result.ok) {
            if (result.retryable) break;
            commit((items) =>
              items.map((x) => (x.clientId === clientId ? { ...x, error: result.error } : x)),
            );
          } else {
            if (alive.current) accept(result.message);
            commit((items) => items.filter((x) => x.clientId !== clientId));
          }
        } catch {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    } finally {
      busy.current = false;
    }
  }, [socket, accept, commit]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!connected) return;
    void flush();
    const timer = setInterval(flush, 3000);
    return () => clearInterval(timer);
  }, [connected, flush]);
  useEffect(() => {
    if (connected) void flush();
  }, [queue, connected, flush]);

  return {
    queue,
    enqueue: (conversationId, text, kind) =>
      commit((items) => [
        ...items,
        {
          conversationId,
          text,
          kind,
          clientId: crypto.randomUUID(),
          createdAt: new Date().toISOString(),
        },
      ]),
    retry: (clientId) =>
      commit((items) =>
        items.map((item) => (item.clientId === clientId ? { ...item, error: null } : item)),
      ),
    discard: (clientId) => commit((items) => items.filter((item) => item.clientId !== clientId)),
  };
}
