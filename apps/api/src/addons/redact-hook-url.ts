// The last segment of a webhook URL is a secret: keep it, and any query, out of request logs.
export function redactHookUrl(url: string): string {
  return url.replace(/(\/v1\/hooks\/[^/?]+\/[^/?]+\/)[^/?]+/, "$1[redacted]").replace(/(\/v1\/hooks\/[^?]*\?).*/, "$1[redacted]");
}
