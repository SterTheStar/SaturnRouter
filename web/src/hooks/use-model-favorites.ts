import { useCallback, useEffect, useState } from "react";

const FAVORITES_STORAGE_KEY = "saturn_model_favorites";

function readFavorites(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is string => typeof value === "string");
  } catch {
    return [];
  }
}

function writeFavorites(ids: string[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Storage can be unavailable (private mode); favorites stay in memory.
  }
}

/**
 * Favorite model ids (public routing ids) persisted in localStorage, so the
 * picker can keep a "Featured" group at the top.
 */
export function useModelFavorites() {
  const [favoriteIds, setFavoriteIds] = useState<string[]>(readFavorites);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === FAVORITES_STORAGE_KEY) setFavoriteIds(readFavorites());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  const toggleFavorite = useCallback((id: string) => {
    setFavoriteIds((previous) => {
      const next = previous.includes(id)
        ? previous.filter((value) => value !== id)
        : [...previous, id];
      writeFavorites(next);
      return next;
    });
  }, []);

  return { favoriteIds, toggleFavorite };
}
