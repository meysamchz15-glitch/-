import { useCallback, useEffect, useState } from 'react';
import type { StudioLogEntry, StudioLogLevel, StudioLogSource } from '../shared/types';
import { mergeAndSortStudioLogs } from './diagnostics';

const MAX_CLIENT_LOGS = 180;
let clientSeq = 1;
let clientEntries: StudioLogEntry[] = [];
let serverEntries: StudioLogEntry[] = [];
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

export function pushClientLog(input: {
  id?: string;
  source?: StudioLogSource;
  level: StudioLogLevel;
  stage: string;
  title: string;
  detail: string;
  cause?: string;
  suggestion?: string;
  endpoint?: string;
  httpStatus?: number;
  durationMs?: number;
  episodeId?: string;
  clipId?: string;
}): StudioLogEntry {
  const id = input.id || `cli-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const idx = clientEntries.findIndex((e) => e.id === id);
  const entry: StudioLogEntry = {
    id,
    seq: idx >= 0 ? clientEntries[idx].seq : clientSeq++,
    timestamp: new Date().toISOString(),
    source: input.source || 'client',
    level: input.level,
    stage: input.stage,
    title: input.title,
    detail: input.detail,
    cause: input.cause,
    suggestion: input.suggestion,
    endpoint: input.endpoint,
    httpStatus: input.httpStatus,
    durationMs: input.durationMs,
    episodeId: input.episodeId,
    clipId: input.clipId,
  };

  if (idx >= 0) {
    clientEntries = clientEntries.map((item, i) => (i === idx ? entry : item));
  } else {
    clientEntries = [entry, ...clientEntries].slice(0, MAX_CLIENT_LOGS);
  }
  notifyListeners();
  return entry;
}

export function beginClientLog(params: {
  source?: StudioLogSource;
  stage: string;
  title: string;
  detail: string;
  endpoint?: string;
  episodeId?: string;
  clipId?: string;
}) {
  const startedAt = Date.now();
  const id = `cli-${startedAt}-${Math.random().toString(36).slice(2, 7)}`;
  pushClientLog({
    id,
    level: 'running',
    ...params,
  });

  return {
    id,
    succeed: (detail: string, extra?: { title?: string; httpStatus?: number; suggestion?: string }) =>
      pushClientLog({
        id,
        source: params.source,
        stage: params.stage,
        endpoint: params.endpoint,
        episodeId: params.episodeId,
        clipId: params.clipId,
        level: 'success',
        title: extra?.title || params.title,
        detail,
        httpStatus: extra?.httpStatus ?? 200,
        suggestion: extra?.suggestion,
        durationMs: Date.now() - startedAt,
      }),
    warn: (detail: string, extra?: { title?: string; cause?: string; suggestion?: string }) =>
      pushClientLog({
        id,
        source: params.source,
        stage: params.stage,
        endpoint: params.endpoint,
        episodeId: params.episodeId,
        clipId: params.clipId,
        level: 'warning',
        title: extra?.title || params.title,
        detail,
        cause: extra?.cause,
        suggestion: extra?.suggestion,
        durationMs: Date.now() - startedAt,
      }),
    fail: (
      detail: string,
      extra?: {
        title?: string;
        cause?: string;
        suggestion?: string;
        httpStatus?: number;
      }
    ) =>
      pushClientLog({
        id,
        source: params.source,
        stage: params.stage,
        endpoint: params.endpoint,
        episodeId: params.episodeId,
        clipId: params.clipId,
        level: 'error',
        title: extra?.title || params.title,
        detail,
        cause: extra?.cause,
        suggestion: extra?.suggestion,
        httpStatus: extra?.httpStatus,
        durationMs: Date.now() - startedAt,
      }),
  };
}

export async function refreshServerLogs(): Promise<StudioLogEntry[]> {
  try {
    const res = await fetch('/api/logs?limit=220');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.logs)) {
        serverEntries = data.logs as StudioLogEntry[];
        notifyListeners();
      }
    }
  } catch {
    // Keep existing logs on transient network error
  }
  return mergeAndSortStudioLogs(serverEntries, clientEntries);
}

export async function clearAllStudioLogs(): Promise<void> {
  clientEntries = [];
  serverEntries = [];
  notifyListeners();
  try {
    await fetch('/api/logs/clear', { method: 'POST' });
  } catch {
    // Ignore transient network error
  }
}

export function useStudioLogs(activePolling: boolean) {
  const [logs, setLogs] = useState<StudioLogEntry[]>(() =>
    mergeAndSortStudioLogs(serverEntries, clientEntries)
  );

  const sync = useCallback(() => {
    setLogs(mergeAndSortStudioLogs(serverEntries, clientEntries));
  }, []);

  useEffect(() => {
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, [sync]);

  useEffect(() => {
    void refreshServerLogs();
    const intervalMs = activePolling ? 2000 : 8000;
    const timer = setInterval(() => {
      void refreshServerLogs();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [activePolling]);

  return {
    logs,
    refresh: refreshServerLogs,
    clearAll: clearAllStudioLogs,
  };
}
