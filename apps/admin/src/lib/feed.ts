'use client';

import { useSyncExternalStore } from 'react';

/** Zal sahifasidagi "Jonli" lentasi: WS hodisalari (faqat shu tab xotirasida, oxirgi 12 ta) */
export type FeedKind = 'order' | 'call' | 'timeOver' | 'selfEnded' | 'pcOn' | 'pcOff';
export interface FeedItem {
  id: number;
  kind: FeedKind;
  text: string;
  at: number;
}

const MAX = 12;
const EMPTY: FeedItem[] = [];
const store = new Map<string, FeedItem[]>();
const listeners = new Set<() => void>();
let seq = 0;

export function pushFeed(clubId: string, kind: FeedKind, text: string) {
  const list = store.get(clubId) ?? EMPTY;
  store.set(clubId, [{ id: ++seq, kind, text, at: Date.now() }, ...list].slice(0, MAX));
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useFeed(clubId: string): FeedItem[] {
  return useSyncExternalStore(
    subscribe,
    () => store.get(clubId) ?? EMPTY,
    () => EMPTY,
  );
}
