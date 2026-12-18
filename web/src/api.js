export async function api(path, { method = 'GET', body, signal } = {}) {
  const form = body instanceof FormData;
  const response = await fetch('/api' + path, {
    method,
    credentials: 'same-origin',
    headers: body && !form ? { 'Content-Type': 'application/json' } : undefined,
    body: body && !form ? JSON.stringify(body) : body,
    signal,
  });
  if (response.status === 401 && !path.startsWith('/auth/'))
    window.dispatchEvent(new Event('relay:expired'));
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    const error = new Error(details.error || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

export const convoPath = (id) => `/conversations/${id}`;
export const fileUrl = (m) => `/api/conversations/${m.conversationId}/messages/${m.id}/file`;
