'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { cn, newSessionHref } from '@kortix/ui';
import { Button } from '@kortix/ui/button';
import { SidebarGlyph } from '@kortix/ui/icons';
import { ProjectSessionList } from '@kortix/ui/workspace';

/**
 * Manus 스타일 3단 레이아웃 셸 (워커 7).
 *
 * 왼쪽: 대화 목록(기존 `ProjectSessionList` 재사용) + 새 대화 버튼.
 * 가운데: 기존 채팅 화면(`children`)을 그대로 둔다 — 메시지 전송·스트리밍·
 * 세션 생성 동작은 바꾸지 않고 배치만 바꾼다.
 * 오른쪽: 에이전트 작업 패널. 기본은 접힘 상태이며, 탭 구조(터미널 /
 * 브라우저 / 파일 변경)와 자리만 만든다. 실제 내용(터미널·브라우저·
 * 파일 변경)은 워커 8 담당이라 지금은 빈 상태 플레이스홀더만 둔다.
 *
 * - 1440px 데스크톱 기준: 왼쪽 목록 + 가운데 채팅 + (열었을 때) 오른쪽
 *   패널이 보인다. 패널을 닫으면 가운데 채팅이 넓어진다.
 * - 패널 열림/닫힘과 활성 탭은 localStorage에 유지한다. 선택된 대화는
 *   URL이 상태다(목록의 각 행이 세션 경로로 가는 링크이고, 활성 행은
 *   `ProjectSessionList`가 URL에서 읽어 표시한다).
 * - 문구는 하드코딩 한국어다. 앱의 정식 i18n은 `translations/<locale>.json`
 *   카탈로그인데 `ko` 로케일이 없다(`src/i18n/catalog.mjs`의 locales는
 *   en/de/it/zh/ja/pt/fr/es/sr, 기본값 en). 한국어 기본 UI를 내려면
 *   하드코딩이 유일한 방법이라 이 방식을 택했고, `ko` 카탈로그 추가는
 *   후속 작업으로 남긴다.
 */

export type ManusWorkPanelTab = 'terminal' | 'browser' | 'files';

const PANEL_OPEN_KEY = 'manus-work-panel-open';
const PANEL_TAB_KEY = 'manus-work-panel-tab';

const WORK_PANEL_TABS: { id: ManusWorkPanelTab; label: string }[] = [
  { id: 'terminal', label: '터미널' },
  { id: 'browser', label: '브라우저' },
  { id: 'files', label: '파일 변경' },
];

const TAB_EMPTY_TEXT: Record<ManusWorkPanelTab, string> = {
  terminal: '터미널 출력이 여기에 표시됩니다.',
  browser: '에이전트 브라우저 화면이 여기에 표시됩니다.',
  files: '에이전트가 바꾼 파일이 여기에 표시됩니다.',
};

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
    if (raw === 'terminal' || raw === 'browser' || raw === 'files') return raw;
  } catch {
    /* 저장소 읽기 실패는 기본값으로 처리 */
  }
  return 'terminal';
}

interface ManusThreeColumnShellProps {
  projectId: string;
  children: React.ReactNode;
}

export function ManusThreeColumnShell({ projectId, children }: ManusThreeColumnShellProps) {
  // 기본은 접힘 상태. 저장된 값은 마운트 후에 읽어 하이드레이션 불일치를 피한다.
  const [panelOpen, setPanelOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ManusWorkPanelTab>('terminal');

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

  return (
    <div className="bg-background flex min-h-0 flex-1 overflow-hidden">
      {/* 왼쪽: 대화 목록 */}
      <aside
        aria-label="대화 목록"
        className="border-border hidden w-72 shrink-0 flex-col border-r md:flex"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-3 pb-2">
          <h2 className="text-sm font-semibold">대화 목록</h2>
          <Button type="button" variant="outline" size="sm" asChild>
            <Link href={newSessionHref(projectId)}>새 대화</Link>
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-3">
          <ProjectSessionList projectId={projectId} hideSpaces />
        </div>
      </aside>

      {/* 가운데: 기존 채팅 화면 그대로 */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">{children}</main>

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
            {WORK_PANEL_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => selectTab(tab.id)}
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
          <div className="border-border min-h-0 flex-1 overflow-y-auto border-t px-4 py-6">
            <p className="text-muted-foreground text-sm">{TAB_EMPTY_TEXT[activeTab]}</p>
            <p className="text-muted-foreground mt-2 text-sm">
              에이전트가 작업을 시작하면 여기에 표시됩니다.
            </p>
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
    </div>
  );
}
