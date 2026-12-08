'use client';

import { useSessionMessages, useSessionStreamConnected } from '@kortix/sdk/react';

/**
 * 작업 패널의 터미널·파일 탭이 함께 읽는 라이브 트랜스크립트.
 *
 * 새 백엔드 API를 만들지 않는다. 데이터는 세션 페이지가 이미 마운트한
 * `useSession`이 소유한 SSE 스트림에서 온다. `useSessionMessages`는 읽기
 * 전용이다. 요청을 새로 시작하지 않고, 스트리밍 델타가 올 때마다 같은 행을
 * 다시 읽는다. `useSession`이 마운트되지 않은 화면(대화 선택 전)에서는
 * 행이 비어 있고, 그 경우 각 탭이 빈 상태를 보여준다.
 */

export interface AgentPanelTranscript {
  /** 선택된 세션이 있다. */
  hasSession: boolean;
  /** 라이브 스트림에 연결됐다. */
  connected: boolean;
  /** `useSession`이 소유한 트랜스크립트 행. 스트리밍 중에는 계속 바뀐다. */
  rows: ReturnType<typeof useSessionMessages>;
}

export function useAgentPanelTranscript(
  projectId: string,
  sessionId?: string | null,
  runtimeSessionId?: string | null,
): AgentPanelTranscript {
  const rows = useSessionMessages({
    projectId,
    sessionId: sessionId ?? '',
    runtimeSessionId: runtimeSessionId ?? null,
  });
  const connected = useSessionStreamConnected(projectId, sessionId ?? '');
  return { hasSession: Boolean(sessionId), connected, rows };
}

/** 한 줄로 줄이고, 길면 `…`으로 자른다. */
export function truncateLine(value: string, maxLength: number): string {
  const line = value.split('\n').find((part) => part.trim().length > 0) ?? '';
  const trimmed = line.trim();
  return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength)}…` : trimmed;
}

/** 도구 입력에서 사람이 읽을 만한 첫 문자열 값(명령·경로·URL 순)을 찾는다. */
export function toolInputSummary(input: { [key: string]: unknown }): string {
  for (const key of ['command', 'commands', 'filePath', 'path', 'file', 'url', 'query', 'prompt']) {
    const value = input[key];
    if (typeof value === 'string' && value.trim().length > 0) return truncateLine(value, 120);
  }
  return '';
}
