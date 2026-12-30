/** The Ubuntu host cannot open the person's browser. Local Windows can, because the server and the person share one PC. */
export function flowBrowserOnServer(): boolean {
  return process.platform === "win32";
}

export const FLOW_HELPER_PORT = 17321;
export const FLOW_HELPER_ORIGIN = `http://127.0.0.1:${FLOW_HELPER_PORT}`;
