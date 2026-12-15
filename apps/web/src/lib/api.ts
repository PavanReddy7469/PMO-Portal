export interface AuthUser {
  id: number;
  username: string;
  email: string;
  name: string;
  employeeId: string | null;
  displayName: string;
  appRole: 'ADMINISTRATOR' | 'MANAGER' | 'USER';
  mustChangePassword: boolean;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const msg = Array.isArray(body.message)
      ? body.message.join(', ')
      : body.message || res.statusText;
    throw new ApiError(res.status, msg, body.code);
  }

  return res.json() as Promise<T>;
}
