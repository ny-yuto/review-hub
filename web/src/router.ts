import { useSyncExternalStore } from "react";

/**
 * 画面は「バッチ一覧」と「カードデッキ」の2つだけなので、ルーターのライブラリは使わない。
 * History API の薄いラッパーで足りる。
 */

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

export function navigate(path: string): void {
  if (path === window.location.pathname) return;
  window.history.pushState(null, "", path);
  for (const listener of listeners) listener();
}

export type Route = { name: "list" } | { name: "deck"; batchId: string };

export function parseRoute(pathname: string): Route {
  const match = /^\/batches\/([^/]+)\/?$/.exec(pathname);
  if (match?.[1]) return { name: "deck", batchId: decodeURIComponent(match[1]) };
  return { name: "list" };
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname);
}
