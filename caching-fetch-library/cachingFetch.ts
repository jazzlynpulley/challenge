// You may edit this file, add new files to support this file,
// and/or add new dependencies to the project as you see fit.
// However, you must not change the surface API presented from this file,
// and you should not need to change any other files in the project to complete the challenge

import { useEffect, useSyncExternalStore } from 'react';

type UseCachingFetch = (url: string) => {
  isLoading: boolean;
  data: unknown;
  error: Error | null;
};

type FetchState = ReturnType<UseCachingFetch>;

/**
 * Design notes
 * ------------
 * - The cache is a module-level Map keyed by URL. Each value is an immutable
 *   `FetchState` object, so it can be handed straight to React as a
 *   `useSyncExternalStore` snapshot (stable reference = no extra renders).
 * - In-flight requests are de-duplicated through `inflight`, so any number of
 *   components asking for the same URL at the same time trigger ONE request.
 * - Fetching from the hook happens in `useEffect`, which never runs during
 *   server rendering. Without preloaded data the server renders the loading
 *   state, the client hydrates the same loading state, then fetches.
 * - `preloadCachingFetch` fills the cache on the server before rendering, and
 *   `serializeCache` / `initializeCache` move it to the browser so hydration
 *   uses the same data and no network request is made.
 */

const LOADING_STATE: FetchState = Object.freeze({
  isLoading: true,
  data: null,
  error: null,
});

const cache = new Map<string, FetchState>();
const inflight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

const notify = () => {
  listeners.forEach((listener) => listener());
};

const setEntry = (url: string, state: FetchState) => {
  cache.set(url, state);
  notify();
};

const toError = (value: unknown): Error =>
  value instanceof Error ? value : new Error(String(value));

/**
 * Fetches `url` and stores the result in the cache.
 * Concurrent calls for the same URL share a single request.
 * Never rejects: failures are stored in the cache as an `error` state.
 */
const fetchIntoCache = (url: string): Promise<void> => {
  const existing = inflight.get(url);
  if (existing) return existing;

  const request = fetch(url)
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(
          `Request to ${url} failed with status ${response.status} ${response.statusText}`.trim(),
        );
      }
      return response.json() as Promise<unknown>;
    })
    .then(
      (data) => {
        // Ignore results for requests that were abandoned by wipeCache().
        if (inflight.get(url) !== request) return;
        setEntry(url, { isLoading: false, data, error: null });
      },
      (error: unknown) => {
        if (inflight.get(url) !== request) return;
        setEntry(url, { isLoading: false, data: null, error: toError(error) });
      },
    )
    .finally(() => {
      if (inflight.get(url) === request) inflight.delete(url);
    });

  inflight.set(url, request);
  return request;
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * 1. Implement a caching fetch hook. The hook should return an object with the following properties:
 * - isLoading: a boolean that is true when the fetch is in progress and false otherwise
 * - data: the data returned from the fetch, or null if the fetch has not completed
 * - error: an error object if the fetch fails, or null if the fetch is successful
 *
 * This hook is called three times on the client:
 *  - 1 in App.tsx
 *  - 2 in Person.tsx
 *  - 3 in Name.tsx
 *
 * Acceptance Criteria:
 * 1. The application at /appWithoutSSRData should properly render, with JavaScript enabled, you should see a list of people.
 * 2. You should only see 1 network request in the browser's network tab when visiting the /appWithoutSSRData route.
 * 3. You have not changed any code outside of this file to achieve this.
 * 4. This file passes a type-check.
 *
 */
export const useCachingFetch: UseCachingFetch = (url) => {
  const getSnapshot = () => cache.get(url) ?? LOADING_STATE;
  // The same snapshot function is used for the server and for hydration:
  // both read the cache, which on the client was seeded by initializeCache().
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!cache.has(url)) {
      void fetchIntoCache(url);
    }
  }, [url]);

  return state;
};

/**
 * 2. Implement a preloading caching fetch function. The function should fetch the data.
 *
 * This function will be called once on the server before any rendering occurs.
 *
 * Any subsequent call to useCachingFetch should result in the returned data being available immediately.
 * Meaning that the page should be completely serverside rendered on /appWithSSRData
 *
 * Acceptance Criteria:
 * 1. The application at /appWithSSRData should properly render, with JavaScript disabled, you should see a list of people.
 * 2. You have not changed any code outside of this file to achieve this.
 * 3. This file passes a type-check.
 *
 */
export const preloadCachingFetch = async (url: string): Promise<void> => {
  const entry = cache.get(url);
  if (entry && !entry.isLoading) return;
  await fetchIntoCache(url);
};

/**
 * 3.1 Implement a serializeCache function that serializes the cache to a string.
 * 3.2 Implement an initializeCache function that initializes the cache from a serialized cache string.
 *
 * Together, these two functions will help the framework transfer your cache to the browser.
 *
 * The framework will call `serializeCache` on the server to serialize the cache to a string and inject it into the dom.
 * The framework will then call `initializeCache` on the browser with the serialized cache string to initialize the cache.
 *
 * Acceptance Criteria:
 * 1. The application at /appWithSSRData should properly render, with JavaScript enabled, you should see a list of people.
 * 2. You should not see any network calls to the people API when visiting the /appWithSSRData route.
 * 3. You have not changed any code outside of this file to achieve this.
 * 4. This file passes a type-check.
 *
 */

type SerializedEntry =
  { url: string; data: unknown } | { url: string; error: string };

export const serializeCache = (): string => {
  const entries: SerializedEntry[] = [];
  cache.forEach((state, url) => {
    if (state.isLoading) return; // nothing useful to transfer
    entries.push(
      state.error
        ? { url, error: state.error.message }
        : { url, data: state.data },
    );
  });

  // The framework injects this string verbatim into a single-quoted JS string
  // inside a <script> tag. URI-encoding leaves no quotes, backslashes, `<`
  // or line terminators, so the payload cannot break out of the string or
  // the script element (no XSS via API data), and it round-trips exactly.
  return encodeURIComponent(JSON.stringify(entries)).replace(/'/g, '%27');
};

export const initializeCache = (serializedCache: string): void => {
  if (!serializedCache) return;

  let entries: unknown;
  try {
    entries = JSON.parse(decodeURIComponent(serializedCache));
  } catch (error) {
    console.error(
      'initializeCache: could not parse the serialized cache',
      error,
    );
    return;
  }
  if (!Array.isArray(entries)) return;

  for (const entry of entries as SerializedEntry[]) {
    if (!entry || typeof entry.url !== 'string') continue;
    cache.set(
      entry.url,
      'error' in entry
        ? { isLoading: false, data: null, error: new Error(entry.error) }
        : { isLoading: false, data: entry.data, error: null },
    );
  }
  notify();
};

export const wipeCache = (): void => {
  cache.clear();
  inflight.clear();
  notify();
};
