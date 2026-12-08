'use client';

import { useState } from 'react';

import { cn } from '@kortix/ui';

import { AgentBrowserTab } from './browser-tab';
import { AgentFileChangesTab } from './files-tab';
import { AgentTerminalLog } from './terminal-log';

/**
 * 에이전트 작업 패널(워커 8).
 *
 * 탭 3개: 터미널(에이전트 실행 로그 스트리밍) / 브라우저(샌드박스 브라우저
 * 화면) / 파일 변경(바뀐 파일 목록 + 변경 요약). 새 백엔드 API를 만들지
 * 않고, 기존 세션/샌드박스 API와 SSE 스트림(`useSessionMessages`,
 * `useSessionBrowser`, PTY는 kortixd의 `/kortix/pty`)을 그대로 쓴다.
 * 문구는 한국어 하드코딩이다(셸과 같은 이유).
 *
 * 두 가지로 쓴다.
 * 1. 단독: `AgentWorkPanel` — 탭 바까지 갖춘 패널 전체. 아무 곳에나 놓는다.
 * 2. 셸 안: `AgentWorkPanelContent` — 탭 바 없이 내용만. 워커 7의 셸
 *    (`features/manus-shell/manus-three-column-shell.tsx`)이 이미 탭 바와
 *    `activeTab` 상태를 갖고 있어서, 셸은 이쪽을 쓰는 것이 맞다. 셸에
 *    붙이는 방법은 아래 `AgentWorkPanelContent` 주석을 본다.
 */

export type AgentWorkPanelTab = 'terminal' | 'browser' | 'files';

const AGENT_WORK_PANEL_TABS: { id: AgentWorkPanelTab; label: string }[] = [
  { id: 'terminal', label: '터미널' },
  { id: 'browser', label: '브라우저' },
  { id: 'files', label: '파일 변경' },
];

export interface AgentWorkPanelProps {
  projectId: string;
  /** 라우트 세션 id. 없으면 세 탭 모두 빈 상태를 보여준다. */
  sessionId?: string | null;
  /** `useSession`이 고정한 런타임 세션 id. 없으면 라우트 id로 읽는다. */
  runtimeSessionId?: string | null;
  defaultTab?: AgentWorkPanelTab;
  className?: string;
}

/**
 * 내용만 렌더링한다. 셸이 탭 바를 갖고 있을 때 쓴다.
 *
 * 셸(`manus-three-column-shell.tsx`)에 붙이는 방법 — 셸 파일의 오른쪽
 * 패널 본문(지금은 `TAB_EMPTY_TEXT[activeTab]` 플레이스홀더를 그리는
 * `<div className="border-border min-h-0 flex-1 overflow-y-auto border-t px-4 py-6">`)
 * 를 아래와 같이 바꾼다. 셸 파일 자체는 워커 8이 고치지 않는다.
 *
 * ```tsx
 * import { AgentWorkPanelContent } from '@/features/agent-panel/agent-work-panel';
 *
 * <div className="border-border min-h-0 flex-1 overflow-y-auto border-t px-4 py-6">
 *   <AgentWorkPanelContent
 *     projectId={projectId}
 *     sessionId={sessionId}
 *     tab={activeTab}
 *   />
 * </div>
 * ```
 *
 * 단, 셸의 props에는 지금 `projectId`만 있다. `sessionId`는 셸이 받는
 * props에 새로 넣어줘야 한다. 세션 페이지
 * (`app/[locale]/(app)/workspaces/[id]/sessions/[sessionId]/page.tsx`)는
 * 라우트 파라미터에서 `sessionId`를 갖고 있으니
 * `<ManusThreeColumnShell projectId={projectId} sessionId={sessionId}>`로
 * 넘기면 된다. 채팅 페이지(`workspaces/[id]/chat/page.tsx`)에는 세션이
 * 없어서 `sessionId`를 넘기지 않는다. 그러면 세 탭이 빈 상태를 보여준다.
 * `runtimeSessionId`는 세션 페이지의 `useSession` 결과에서 오는데, 셸
 * 밖에서 이미 마운트된 `useSession`과 같은 값을 넘기면 된다. 없어도
 * 라우트 id로 동작한다.
 */
export function AgentWorkPanelContent({
  projectId,
  sessionId,
  runtimeSessionId,
  tab,
}: AgentWorkPanelProps & { tab: AgentWorkPanelTab }) {
  if (tab === 'browser') {
    return <AgentBrowserTab projectId={projectId} sessionId={sessionId} />;
  }
  if (tab === 'files') {
    return (
      <AgentFileChangesTab
        projectId={projectId}
        sessionId={sessionId}
        runtimeSessionId={runtimeSessionId}
      />
    );
  }
  return (
    <AgentTerminalLog
      projectId={projectId}
      sessionId={sessionId}
      runtimeSessionId={runtimeSessionId}
    />
  );
}

/** 탭 바까지 갖춘 패널 전체. 셸 밖에서 단독으로 쓸 때 쓴다. */
export function AgentWorkPanel({
  projectId,
  sessionId,
  runtimeSessionId,
  defaultTab = 'terminal',
  className,
}: AgentWorkPanelProps) {
  const [activeTab, setActiveTab] = useState<AgentWorkPanelTab>(defaultTab);
  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <div role="tablist" aria-label="작업 패널 탭" className="flex shrink-0 gap-1 px-3 pb-2">
        {AGENT_WORK_PANEL_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              'rounded-md px-2.5 py-1.5 text-sm',
              activeTab === tab.id
                ? 'bg-accent font-medium'
                : 'text-muted-foreground hover:bg-accent/60',
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
        <AgentWorkPanelContent
          projectId={projectId}
          sessionId={sessionId}
          runtimeSessionId={runtimeSessionId}
          tab={activeTab}
        />
      </div>
    </div>
  );
}
