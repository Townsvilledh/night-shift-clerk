// sample-app entry point.
export function greet(name) {
  // TODO: localise this greeting once the i18n catalogue lands
  return `hello, ${name}`;
}

// FIXME: retries are unbounded when the upstream hangs; cap them
export async function fetchWithRetry(url, fetchFn = fetch) {
  for (;;) {
    try {
      return await fetchFn(url);
    } catch {
      await new Promise((resolveWait) => setTimeout(resolveWait, 250));
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(greet("night shift"));
}
