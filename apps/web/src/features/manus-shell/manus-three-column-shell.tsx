'use client';

import { useEffect, useState } from 'react';

import { cn } from '@kortix/ui';
import { Button } from '@kortix/ui/button';
import { SidebarGlyph } from '@kortix/ui/icons';

import { AgentWorkPanelContent } from '@/features/agent-panel/agent-work-panel';
import { ConversationList } from './conversation-list';

/**
 * Manus 스타일 3단 레이아웃 셸 (워커 7).
 *
 * 왼쪽: 대화 목록(`ConversationList`, 검색 + 새 대화 버튼 포함).
 * 가운데: 기존 채팅 화면(`children`)을 그대로 둔다 — 메시지 전송·스트리밍·
 * 세션 생성 동작은 바꾸지 않고 배치만 바꾼다.
 * 오른쪽: 에이전트 작업 패널. 기본은 접힘 상태이며, 탭 구조(터미널 /
 * 브라우저 / 파일 변경)와 자리만 만든다. 본문은 워커 8의
 * `AgentWorkPanelContent`를 그대로 붙인다. 호출자가 `githubPanel`을 넘기면
 * GitHub 탭이 하나 더 생긴다.
 *
 * - 모바일(767px 이하): 왼쪽은 드로어, 오른쪽은 바텀 시트
 *   (`responsive.css`). 열림 상태는 루트의 `data-mobile-drawer` /
 *   `data-mobile-panel` 속성으로 CSS에 전한다. 닫기는 버튼/스크림/
 *   Escape 키로 한다.
 *
 * - 1440px 데스크톱 기준: 왼쪽 목록 + 가운데 채팅 + (열었을 때) 오른쪽
 *   패널이 보인다. 패널을 닫으면 가운데 채팅이 넓어진다.
 * - 패널 열림/닫힘과 활성 탭은 localStorage에 유지한다. 선택된 대화는
 *   URL이 상태다(목록의 각 행이 세션 경로로 가는 링크이고, 활성 행은
 *   `ConversationList` 안의 `ProjectSessionList`가 URL에서 읽어 표시한다).
 * - 문구는 하드코딩 한국어다. 앱의 정식 i18n은 `translations/<locale>.json`
 *   카탈로그인데 `ko` 로케일이 없다(`src/i18n/catalog.mjs`의 locales는
 *   en/de/it/zh/ja/pt/fr/es/sr, 기본값 en). 한국어 기본 UI를 내려면
 *   하드코딩이 유일한 방법이라 이 방식을 택했고, `ko` 카탈로그 추가는
 *   후속 작업으로 남긴다.
 */

export type ManusWorkPanelTab = 'terminal' | 'browser' | 'files' | 'github';

const PANEL_OPEN_KEY = 'manus-work-panel-open';
const PANEL_TAB_KEY = 'manus-work-panel-tab';

const WORK_PANEL_TABS: { id: ManusWorkPanelTab; label: string }[] = [
  { id: 'terminal', label: '터미널' },
  { id: 'browser', label: '브라우저' },
  { id: 'files', label: '파일 변경' },
];

function readStoredPanelOpen(): boolean {
  try {
    return window.localStorage.getItem(PANEL_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function readStoredPanelTab(): ManusWorkPanelTab {
  try {
    const raw = window.localStorage.getItem(PANEL_TAB_KEY);
    if (raw === 'terminal' || raw === 'browser' || raw === 'files' || raw === 'github')
      return raw;
  } catch {
    /* 저장소 읽기 실패는 기본값으로 처리 */
  }
  return 'terminal';
}

interface ManusThreeColumnShellProps {
  projectId: string;
  /** 라우트 세션 id. 없으면 작업 패널 세 탭이 빈 상태를 보여준다. */
  sessionId?: string;
  /** 작업 패널에 GitHub 탭으로 붙일 패널. 없으면 GitHub 탭이 생기지 않는다. */
  githubPanel?: React.ReactNode;
  children: React.ReactNode;
}

export function ManusThreeColumnShell({
  projectId,
  sessionId,
  githubPanel,
  children,
}: ManusThreeColumnShellProps) {
  // 기본은 접힘 상태. 저장된 값은 마운트 후에 읽어 하이드레이션 불일치를 피한다.
  const [panelOpen, setPanelOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ManusWorkPanelTab>('terminal');
  // 모바일 전용: 왼쪽 대화 목록 드로어 열림 상태. 데스크톱에서는 쓰지 않는다.
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  useEffect(() => {
    setPanelOpen(readStoredPanelOpen());
    setActiveTab(readStoredPanelTab());
  }, []);

  const togglePanel = () => {
    setPanelOpen((open) => {
      const next = !open;
      try {
        window.localStorage.setItem(PANEL_OPEN_KEY, next ? '1' : '0');
      } catch {
        /* 저장 실패해도 토글은 동작한다 */
      }
      return next;
    });
  };

  const selectTab = (tab: ManusWorkPanelTab) => {
    setActiveTab(tab);
    try {
      window.localStorage.setItem(PANEL_TAB_KEY, tab);
    } catch {
      /* 저장 실패해도 탭 전환은 동작한다 */
    }
  };

  // Escape: 모바일 드로어부터, 다음으로 작업 패널을 닫는다.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (mobileDrawerOpen) {
        setMobileDrawerOpen(false);
        return;
      }
      if (panelOpen) {
        setPanelOpen(false);
        try {
          window.localStorage.setItem(PANEL_OPEN_KEY, '0');
        } catch {
          /* 저장 실패해도 닫기는 동작한다 */
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileDrawerOpen, panelOpen]);

  const closeMobile = () => {
    setMobileDrawerOpen(false);
    if (panelOpen) togglePanel();
  };

  // GitHub 탭은 githubPanel을 받은 경우에만 보인다. 패널이 없는데 저장된
  // 활성 탭이 'github'이면 터미널로 되돌린다 — 없는 탭에 머물면 본문이
  // 빈 탭을 받는다.
  const visibleTabs: { id: ManusWorkPanelTab; label: string }[] = githubPanel
    ? [...WORK_PANEL_TABS, { id: 'github', label: 'GitHub' }]
    : WORK_PANEL_TABS;
  const visibleTab = activeTab === 'github' && !githubPanel ? 'terminal' : activeTab;

  return (
    <div
      data-manus-shell
      data-mobile-drawer={mobileDrawerOpen ? 'open' : undefined}
      data-mobile-panel={panelOpen ? 'open' : undefined}
      className="bg-background flex min-h-0 flex-1 overflow-hidden"
    >
      {/* 왼쪽: 대화 목록 */}
      <aside
        aria-label="대화 목록"
        className="border-border hidden w-72 shrink-0 flex-col border-r md:flex"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-3 pb-2">
          <h2 className="text-sm font-semibold">대화 목록</h2>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="md:hidden"
            onClick={() => setMobileDrawerOpen(false)}
            aria-label="대화 목록 닫기"
          >
            닫기
          </Button>
        </div>
        <ConversationList projectId={projectId} />
      </aside>

      {/* 가운데: 기존 채팅 화면 그대로 */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* 모바일 전용 상단 바: 드로어/시트 열기 버튼 2개 */}
        <div className="border-border flex shrink-0 items-center gap-2 border-b px-2 py-2 md:hidden">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setMobileDrawerOpen(true)}
            aria-label="대화 목록 열기"
          >
            대화 목록
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (!panelOpen) togglePanel();
            }}
            aria-label="작업 패널 열기"
          >
            작업 패널
          </Button>
        </div>
        {children}
      </main>

      {/* 오른쪽: 에이전트 작업 패널 (기본 접힘) */}
      {panelOpen ? (
        <aside
          aria-label="작업 패널"
          className="border-border hidden w-[380px] shrink-0 flex-col border-l xl:flex"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-3 pb-2">
            <h2 className="text-sm font-semibold">작업 패널</h2>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={togglePanel}
              aria-label="작업 패널 닫기"
            >
              <SidebarGlyph className="size-4" mirrored />
            </Button>
          </div>
          <div role="tablist" aria-label="작업 패널 탭" className="flex shrink-0 gap-1 px-3 pb-2">
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={visibleTab === tab.id}
                onClick={() => selectTab(tab.id)}
                className={cn(
                  'rounded-md px-2.5 py-1.5 text-sm',
                  visibleTab === tab.id
                    ? 'bg-accent font-medium'
                    : 'text-muted-foreground hover:bg-accent/60',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="border-border min-h-0 flex-1 overflow-y-auto border-t px-4 py-6">
            {visibleTab === 'github' ? (
              githubPanel
            ) : (
              <AgentWorkPanelContent
                projectId={projectId}
                sessionId={sessionId}
                tab={visibleTab}
              />
            )}
          </div>
        </aside>
      ) : (
        <div className="border-border hidden w-10 shrink-0 flex-col items-center border-l pt-3 lg:flex">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={togglePanel}
            aria-label="작업 패널 열기"
            title="작업 패널 열기"
          >
            <SidebarGlyph className="size-4" mirrored />
          </Button>
          <span
            aria-hidden="true"
            className="text-muted-foreground mt-2 text-xs [writing-mode:vertical-rl]"
          >
            작업 패널
          </span>
        </div>
      )}

      {/* 모바일: 드로어/시트 열림 시 배경 스크림. 클릭하면 닫는다. */}
      {(mobileDrawerOpen || panelOpen) && (
        <div className="manus-mobile-scrim" onClick={closeMobile} />
      )}
    </div>
  );
}
