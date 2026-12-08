'use client';

import { useEffect, useMemo, useRef } from 'react';

import { cn } from '@kortix/ui';

import { PanelEmptyState, PanelErrorState, PanelLoadingState } from './panel-states';
import {
  toolInputSummary,
  truncateLine,
  useAgentPanelTranscript,
} from './use-agent-panel-transcript';

/**
 * 터미널 탭 — 에이전트 실행 로그(읽기 전용 스트리밍).
 *
 * 대화형 셸이 아니다. 에이전트가 부른 도구(`exec`·`write`·`edit`·브라우저 등)를
 * 라이브 트랜스크립트에서 읽어 실행 중/완료/오류와 함께 한 줄씩 보여준다.
 * 대화형 터미널이 필요하면 `@kortix/ui/terminal`의 `SessionTerminal`
 * (`SessionTerminalPanel`, PTY + xterm, 세션 상세 패널이 쓰는 것과 같은 것)을
 * 쓰면 된다. 이 패널에는 붙이지 않았다. 좁은 패널에 두 개의 터미널을 두면
 * 어느 것이 에이전트 로그인지 헷갈리기 때문이다.
 *
 * 상태:
 * - 세션 없음 → 빈 상태. - 스트림 미연결 + 기록 없음 → 로딩 상태.
 * - 스트림 연결 + 기록 없음 → 빈 상태. - 스트림 끊김 + 기록 있음 → 에러
 *   배너와 함께 지금까지의 기록을 유지한다.
 */

const TOOL_STATUS_LABEL: Record<string, string> = {
  pending: '대기 중',
  running: '실행 중',
  completed: '완료',
  error: '오류',
};

interface TerminalLogLine {
  key: string;
  tool: string;
  status: string;
  detail: string;
  output: string;
}

function deriveLogLines(
  rows: ReturnType<typeof useAgentPanelTranscript>['rows'],
): TerminalLogLine[] {
  const lines: TerminalLogLine[] = [];
  for (const row of rows) {
    for (const part of row.parts) {
      if (part.type !== 'tool') continue;
      const state = part.state;
      const detail =
        toolInputSummary(state.input) ||
        (state.status === 'completed' ? state.title : '') ||
        (state.status === 'running' ? (state.title ?? '') : '');
      let output = '';
      if (state.status === 'completed') output = truncateLine(state.output, 200);
      if (state.status === 'error') output = truncateLine(state.error, 200);
      lines.push({
        key: part.id,
        tool: part.tool,
        status: state.status,
        detail,
        output,
      });
    }
  }
  return lines;
}

export function AgentTerminalLog({
  projectId,
  sessionId,
  runtimeSessionId,
}: {
  projectId: string;
  sessionId?: string | null;
  runtimeSessionId?: string | null;
}) {
  const { hasSession, connected, rows } = useAgentPanelTranscript(projectId, sessionId, runtimeSessionId);
  const lines = useMemo(() => deriveLogLines(rows), [rows]);
  const runningCount = lines.filter((line) => line.status === 'running' || line.status === 'pending').length;
  const logRef = useRef<HTMLDivElement>(null);

  // 새 로그가 오면 맨 아래로 따라간다.
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);

  if (!hasSession) {
    return (
      <PanelEmptyState
        title="선택된 대화가 없습니다."
        hint="대화를 선택하면 에이전트 실행 로그가 여기에 표시됩니다."
      />
    );
  }

  if (lines.length === 0 && !connected) {
    return <PanelLoadingState label="에이전트 출력을 기다리는 중입니다." />;
  }

  if (lines.length === 0) {
    return (
      <PanelEmptyState
        title="아직 실행 기록이 없습니다."
        hint="에이전트가 작업을 시작하면 여기에 표시됩니다."
      />
    );
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex shrink-0 items-center justify-between gap-2 px-1">
        <p className="text-muted-foreground text-xs">
          {runningCount > 0 ? `실행 중 ${runningCount}개` : '실행 중이 아닙니다.'}
        </p>
        {connected ? (
          <p className="text-xs">연결됨</p>
        ) : (
          <p className="text-xs" role="alert">
            연결이 끊겼습니다.
          </p>
        )}
      </div>
      {!connected ? (
        <PanelErrorState
          title="실시간 연결이 끊겼습니다."
          message="아래는 끊기기 전까지의 기록입니다. 대화 화면을 새로고침하면 다시 연결됩니다."
        />
      ) : null}
      <div ref={logRef} className="min-h-0 flex-1 overflow-y-auto font-mono text-xs">
        <ol className="flex flex-col gap-2">
          {lines.map((line) => (
            <li key={line.key} className="rounded-md border px-2.5 py-2">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium',
                    line.status === 'error'
                      ? 'bg-destructive/10 text-destructive'
                      : line.status === 'running' || line.status === 'pending'
                        ? 'bg-accent'
                        : 'text-muted-foreground bg-accent/60',
                  )}
                >
                  {TOOL_STATUS_LABEL[line.status] ?? line.status}
                </span>
                <span className="min-w-0 flex-1 truncate font-semibold">{line.tool}</span>
              </div>
              {line.detail ? <p className="mt-1 break-all whitespace-pre-wrap">{line.detail}</p> : null}
              {line.output ? (
                <p className="text-muted-foreground mt-1 break-all whitespace-pre-wrap">{line.output}</p>
              ) : null}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
