'use client';

import { useMemo } from 'react';

import { PanelEmptyState, PanelLoadingState } from './panel-states';
import { useAgentPanelTranscript } from './use-agent-panel-transcript';

/**
 * 파일 변경 탭 — 에이전트가 바꾼 파일 목록 + 변경 요약.
 *
 * 데이터는 라이브 트랜스크립트에서 온다. 새 백엔드 API를 만들지 않는다.
 * `patch` 파트가 파일 목록을 주고, `write`·`edit`·`apply_patch` 도구 호출이
 * 바뀐 경로를 준다. 같은 파일이 여러 번 바뀌면 한 줄로 합친다.
 *
 * 한계(의도적): 트랜스크립트만으로는 파일별 추가/수정 여부를 알 수 없어
 * 상태는 `변경` 또는 `삭제`만 보여준다. 파일별 git 상태와 한 줄 한 줄의
 * diff(`@kortix/ui/diff`의 `DiffView`)는 세션 상세 패널의 `SessionChanges`
 * (`@kortix/ui/session-panel`)가 이미 갖고 있다. 이 탭을 그 수준으로
 * 올리는 것은 후속 작업이다. diff 요약은 지금 바뀐 파일 수와 상태별
 * 개수까지만 보여준다.
 */

const FILE_TOOL_NAMES = new Set(['write', 'edit', 'apply_patch', 'delete', 'remove']);
const DELETE_TOOL_NAMES = new Set(['delete', 'remove']);

type FileChangeStatus = '변경' | '삭제';

interface FileChange {
  path: string;
  status: FileChangeStatus;
  tool: string;
}

function filePathFromInput(input: { [key: string]: unknown }): string {
  for (const key of ['filePath', 'path', 'file']) {
    const value = input[key];
    if (typeof value === 'string' && value.trim().length > 0) return value.trim();
  }
  return '';
}

function deriveFileChanges(
  rows: ReturnType<typeof useAgentPanelTranscript>['rows'],
): FileChange[] {
  const byPath = new Map<string, FileChange>();
  for (const row of rows) {
    for (const part of row.parts) {
      if (part.type === 'patch') {
        for (const file of part.files) {
          if (!byPath.has(file)) byPath.set(file, { path: file, status: '변경', tool: 'patch' });
        }
        continue;
      }
      if (part.type !== 'tool') continue;
      if (!FILE_TOOL_NAMES.has(part.tool)) continue;
      const path = filePathFromInput(part.state.input);
      if (!path) continue;
      const status: FileChangeStatus = DELETE_TOOL_NAMES.has(part.tool) ? '삭제' : '변경';
      const prev = byPath.get(path);
      if (!prev || prev.status !== '삭제') {
        byPath.set(path, { path, status, tool: part.tool });
      }
    }
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}

export function AgentFileChangesTab({
  projectId,
  sessionId,
  runtimeSessionId,
}: {
  projectId: string;
  sessionId?: string | null;
  runtimeSessionId?: string | null;
}) {
  const { hasSession, connected, rows } = useAgentPanelTranscript(projectId, sessionId, runtimeSessionId);
  const changes = useMemo(() => deriveFileChanges(rows), [rows]);
  const deletedCount = changes.filter((change) => change.status === '삭제').length;
  const runningCount = useMemo(
    () =>
      rows.flatMap((row) => row.parts).filter(
        (part) =>
          part.type === 'tool' &&
          FILE_TOOL_NAMES.has(part.tool) &&
          (part.state.status === 'running' || part.state.status === 'pending'),
      ).length,
    [rows],
  );

  if (!hasSession) {
    return (
      <PanelEmptyState
        title="선택된 대화가 없습니다."
        hint="대화를 선택하면 에이전트가 바꾼 파일이 여기에 표시됩니다."
      />
    );
  }

  if (changes.length === 0 && !connected) {
    return <PanelLoadingState label="파일 변경 내역을 불러오는 중입니다." />;
  }

  if (changes.length === 0) {
    return (
      <PanelEmptyState
        title="아직 바뀐 파일이 없습니다."
        hint="에이전트가 파일을 바꾸면 여기에 목록이 표시됩니다."
      />
    );
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <p className="text-muted-foreground shrink-0 px-1 text-xs">
        {`바뀐 파일 ${changes.length}개${deletedCount > 0 ? ` · 삭제 ${deletedCount}개` : ''}${runningCount > 0 ? ` · 바꾸는 중 ${runningCount}개` : ''}`}
      </p>
      <ul className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
        {changes.map((change) => (
          <li key={change.path} className="flex items-center gap-2 rounded-md border px-2.5 py-2 text-xs">
            <span
              className={
                change.status === '삭제'
                  ? 'bg-destructive/10 text-destructive shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium'
                  : 'bg-accent shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium'
              }
            >
              {change.status}
            </span>
            <span className="min-w-0 flex-1 truncate font-mono">{change.path}</span>
            <span className="text-muted-foreground shrink-0">{change.tool}</span>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground shrink-0 px-1 text-xs">
        파일별 diff는 세션 상세 패널의 변경 내역에서 확인합니다.
      </p>
    </div>
  );
}
