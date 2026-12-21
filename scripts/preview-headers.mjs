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
  ]) {
    if (typeof incoming[name] === 'string') headers.set(name, incoming[name]);
  }
  headers.set('oai-authenticated-user-id', 'local-preview');
  return headers;
}
