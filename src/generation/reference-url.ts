/** The provider link wins only while a probe says it still answers. Otherwise the local archive is sent. */
export function chooseReferenceUrl(localUrl: string, sourceUrl: string | undefined, alive: boolean): string {
  if (alive && typeof sourceUrl === "string" && /^https:\/\//i.test(sourceUrl)) return sourceUrl;
  return localUrl;
}
