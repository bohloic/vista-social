'use client';

import { useState, useEffect, useCallback } from 'react';
import { sanitizeAllowedValue, buildUrlWithParams } from './url-state';

export { sanitizeAllowedValue, buildUrlWithParams };

export interface UseUrlSyncedTabOptions<T extends string> {
  paramName: string;
  allowed: readonly T[];
  defaultValue: T;
  storageKey?: string;
}

/**
 * Synchronizes an active tab / filter with both URL query parameters (?paramName=...)
 * and sessionStorage so browser refresh never resets the user back to the default tab.
 */
export function useUrlSyncedTab<T extends string>({
  paramName,
  allowed,
  defaultValue,
  storageKey,
}: UseUrlSyncedTabOptions<T>): [T, (next: T) => void, boolean] {
  const [value, setValue] = useState<T>(defaultValue);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let resolved = defaultValue;
    try {
      const sp = new URLSearchParams(window.location.search);
      const fromUrl = sp.get(paramName);
      if (fromUrl && (allowed as readonly string[]).includes(fromUrl)) {
        resolved = fromUrl as T;
      } else if (storageKey) {
        const fromStorage = sessionStorage.getItem(storageKey);
        if (fromStorage && (allowed as readonly string[]).includes(fromStorage)) {
          resolved = fromStorage as T;
          // Sync URL silently so subsequent refreshes preserve it cleanly
          const nextUrl = buildUrlWithParams(
            `${window.location.pathname}${window.location.search}${window.location.hash}`,
            { [paramName]: resolved }
          );
          window.history.replaceState({}, '', nextUrl);
        }
      }
    } catch {
      // ignore storage/URL errors
    }
    setValue(resolved);
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramName, storageKey]);

  const setSyncedValue = useCallback(
    (next: T) => {
      const safeNext = sanitizeAllowedValue(next, allowed, defaultValue);
      setValue(safeNext);
      if (typeof window === 'undefined') return;
      try {
        if (storageKey) {
          sessionStorage.setItem(storageKey, safeNext);
        }
        const nextUrl = buildUrlWithParams(
          `${window.location.pathname}${window.location.search}${window.location.hash}`,
          { [paramName]: safeNext }
        );
        window.history.replaceState({}, '', nextUrl);
      } catch {
        // ignore
      }
    },
    [allowed, defaultValue, paramName, storageKey]
  );

  return [value, setSyncedValue, hydrated];
}

/**
 * Persists non-sensitive UI drafts (e.g. composer text, selected filters, studio inputs)
 * in sessionStorage across page refreshes. Never use for tokens, passwords or financial data.
 */
export function useSessionDraft<T>(
  storageKey: string,
  initialValue: T
): [T, (next: T | ((prev: T) => T)) => void, () => void] {
  const [state, setState] = useState<T>(initialValue);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as T;
        setState(parsed);
      }
    } catch {
      // ignore malformed draft
    }
  }, [storageKey]);

  const setDraft = useCallback(
    (next: T | ((prev: T) => T)) => {
      setState((prev) => {
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        if (typeof window !== 'undefined') {
          try {
            sessionStorage.setItem(storageKey, JSON.stringify(resolved));
          } catch {
            // ignore quota errors
          }
        }
        return resolved;
      });
    },
    [storageKey]
  );

  const clearDraft = useCallback(() => {
    setState(initialValue);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.removeItem(storageKey);
      } catch {
        // ignore
      }
    }
  }, [initialValue, storageKey]);

  return [state, setDraft, clearDraft];
}
