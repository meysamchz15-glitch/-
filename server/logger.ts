import type { StudioLogEntry, StudioLogLevel, StudioLogSource } from '../src/shared/types';

const MAX_SERVER_LOGS = 320;
let seqCounter = 1;
const entries: StudioLogEntry[] = [];

export interface CreateServerLogInput {
  id?: string;
  source: StudioLogSource;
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
}

export function logStudioEvent(input: CreateServerLogInput): StudioLogEntry {
  const id = input.id || `srv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const existingIdx = entries.findIndex((e) => e.id === id);
  const entry: StudioLogEntry = {
    id,
    seq: existingIdx >= 0 ? entries[existingIdx].seq : seqCounter++,
    timestamp: new Date().toISOString(),
    source: input.source,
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

  if (existingIdx >= 0) {
    entries[existingIdx] = entry;
  } else {
    entries.unshift(entry);
    if (entries.length > MAX_SERVER_LOGS) {
      entries.length = MAX_SERVER_LOGS;
    }
  }
  return entry;
}

export function beginTimedServerLog(params: {
  source: StudioLogSource;
  stage: string;
  title: string;
  detail: string;
  endpoint?: string;
  episodeId?: string;
  clipId?: string;
}) {
  const startedAt = Date.now();
  const id = `srv-${startedAt}-${Math.random().toString(36).slice(2, 7)}`;
  logStudioEvent({
    id,
    level: 'running',
    ...params,
  });

  return {
    id,
    succeed: (patch: {
      title?: string;
      detail: string;
      httpStatus?: number;
      suggestion?: string;
    }) =>
      logStudioEvent({
        id,
        source: params.source,
        stage: params.stage,
        endpoint: params.endpoint,
        episodeId: params.episodeId,
        clipId: params.clipId,
        level: 'success',
        title: patch.title || params.title,
        detail: patch.detail,
        httpStatus: patch.httpStatus ?? 200,
        suggestion: patch.suggestion,
        durationMs: Date.now() - startedAt,
      }),
    warn: (patch: {
      title?: string;
      detail: string;
      cause?: string;
      suggestion?: string;
      httpStatus?: number;
    }) =>
      logStudioEvent({
        id,
        source: params.source,
        stage: params.stage,
        endpoint: params.endpoint,
        episodeId: params.episodeId,
        clipId: params.clipId,
        level: 'warning',
        title: patch.title || params.title,
        detail: patch.detail,
        cause: patch.cause,
        suggestion: patch.suggestion,
        httpStatus: patch.httpStatus,
        durationMs: Date.now() - startedAt,
      }),
    fail: (patch: {
      title?: string;
      detail: string;
      cause?: string;
      suggestion?: string;
      httpStatus?: number;
    }) =>
      logStudioEvent({
        id,
        source: params.source,
        stage: params.stage,
        endpoint: params.endpoint,
        episodeId: params.episodeId,
        clipId: params.clipId,
        level: 'error',
        title: patch.title || params.title,
        detail: patch.detail,
        cause: patch.cause,
        suggestion: patch.suggestion,
        httpStatus: patch.httpStatus ?? 500,
        durationMs: Date.now() - startedAt,
      }),
  };
}

export function getServerLogs(limit = 200, level?: StudioLogLevel): StudioLogEntry[] {
  const filtered = level ? entries.filter((e) => e.level === level) : entries;
  return filtered.slice(0, Math.max(1, Math.min(MAX_SERVER_LOGS, limit)));
}

export function clearServerLogs(): void {
  entries.length = 0;
}
