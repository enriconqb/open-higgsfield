import { access } from "node:fs/promises";
import path from "node:path";

async function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}

function windowsRoots(): string[] {
  return [
    process.env["PROGRAMFILES(X86)"],
    process.env.PROGRAMFILES,
    process.env.LOCALAPPDATA,
  ].filter((root): root is string => Boolean(root));
}

/** Edge first, then Chrome. Common Windows install roots, not one hardcoded folder. */
export async function findFlowBrowser(): Promise<string | null> {
  const relatives = [
    path.join("Microsoft", "Edge", "Application", "msedge.exe"),
    path.join("Google", "Chrome", "Application", "chrome.exe"),
  ];
  for (const relative of relatives) {
    for (const root of windowsRoots()) {
      const candidate = path.join(root, relative);
      if (await exists(candidate)) return candidate;
    }
  }
  return null;
}
