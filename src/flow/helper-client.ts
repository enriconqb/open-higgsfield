export const FLOW_HELPER_ORIGIN = "http://127.0.0.1:17321";

export function isPhoneBrowser(): boolean {
  return /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
}

export async function helperFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${FLOW_HELPER_ORIGIN}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
}
