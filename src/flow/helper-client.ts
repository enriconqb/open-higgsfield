export const FLOW_HELPER_ORIGIN = "http://127.0.0.1:17321";

export function isPhoneBrowser(): boolean {
  return /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
}

type LoopbackRequestInit = RequestInit & { targetAddressSpace?: "loopback" };

export async function helperFetch(path: string, init?: RequestInit): Promise<Response> {
  const request: LoopbackRequestInit = {
    ...init,
    targetAddressSpace: "loopback",
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  };
  return fetch(`${FLOW_HELPER_ORIGIN}${path}`, request);
}

export async function loopbackPermission(): Promise<PermissionState | "unknown"> {
  try {
    const result = await navigator.permissions.query({ name: "loopback-network" as PermissionName });
    return result.state;
  } catch {
    return "unknown";
  }
}
