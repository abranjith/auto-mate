import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { SANDBOX_ATTRIBUTE } from '@automate/core';
import { AppBridge, type AppBridgeEvents } from './app-bridge';
import type { AppDataStore } from './app-data-store';

export interface AppFrameProps extends AppBridgeEvents {
  readonly src: string;
  readonly title: string;
  /** Keep the same object while the frame is open: another one opens the app again. */
  readonly store: AppDataStore;
  readonly className: string;
  /** Filled with the open channel, so that **Close** can wait for the last save. */
  readonly bridge?: RefObject<AppBridge | null>;
}

/**
 * The only place an app runs: a frame that may run scripts and nothing else.
 * The bridge listens before the frame can load. If the app tries to open another
 * page, the frame is removed.
 */
export function AppFrame({ src, title, store, className, bridge, ...events }: AppFrameProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef<AppBridgeEvents>(events);
  const [left, setLeft] = useState(false);
  useLayoutEffect(() => { latest.current = events; });
  useLayoutEffect(() => {
    if (!frame.current) return;
    const opened = new AppBridge({
      window, frame: frame.current, store,
      onLoaded: () => latest.current.onLoaded?.(),
      onProblem: (problem) => latest.current.onProblem?.(problem),
      onUnreachable: () => latest.current.onUnreachable?.(),
      onSaving: (state) => latest.current.onSaving?.(state),
      onLeft: () => { setLeft(true); latest.current.onLeft?.(); },
    });
    opened.start();
    if (bridge) bridge.current = opened;
    return () => { opened.close(); if (bridge) bridge.current = null; };
  }, [src, store, bridge]);
  if (left) return null;
  return <iframe ref={frame} title={title} className={className} sandbox={SANDBOX_ATTRIBUTE} referrerPolicy="no-referrer" src={src} />;
}
