export const localPreviewHosts = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
  '::1',
]);

export function previewURL(req, port, localOnly) {
  const hostOrigin = new URL(
    'http://' + (req.headers.host || 'localhost:' + port),
  );
  const url = new URL(req.url, hostOrigin);
  return url.origin === hostOrigin.origin &&
    (!localOnly || localPreviewHosts.has(url.hostname))
    ? url
    : null;
}

// Match the browser's radio contract without forwarding client-supplied identity.
export function previewHeaders(incoming) {
  const headers = new Headers();
  for (const name of [
    'content-type',
    'content-length',
    'origin',
    'sec-fetch-site',
    'accept',
    'x-short-final-scenario',
    'x-short-final-roster',
  ]) {
    if (typeof incoming[name] === 'string') headers.set(name, incoming[name]);
  }
  headers.set('oai-authenticated-user-id', 'local-preview');
  return headers;
}
