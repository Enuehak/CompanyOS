'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useSessionBrowser, useSessionBrowserLiveLink } from '@kortix/sdk/react';

import { PanelEmptyState, PanelErrorState, PanelLoadingState } from './panel-states';

/**
 * 브라우저 탭 — 샌드박스 브라우저 화면(보기 전용).
 *
 * 데이터는 기존 세션 브라우저 API를 그대로 쓴다. `useSessionBrowser`가
 * 5초마다 상태를 폴링하고, 브라우저가 살아 있을 때만
 * `useSessionBrowserLiveLink`로 보기 링크(`view`)를 민다. 링크는 15분짜리라
 * 12분마다 새로 민다. 이 패턴은 세션 상세 패널의 `SessionCloudBrowser`
 * (`packages/ui/src/session/panel/session-cloud-browser.tsx`)와 같다.
 * 다만 그 컴포넌트는 `@kortix/ui/session-panel`에서 export되지 않아서
 * 여기서 최소한의 보기 전용 프레임을 직접 만든다. 조작(제어권 가져오기·
 * Done)은 상세 패널에 맡긴다. `SessionCloudBrowser`를 session-panel
 * entry에서 export하게 되면 이 탭을 그 컴포넌트로 교체하는 것이 후속 작업이다.
 *
 * 상태:
 * - 세션 없음 → 빈 상태. - 조회 중 → 로딩 상태. - 조회 실패 → 에러 상태.
 * - 브라우저 없음 → 빈 상태. - 시작 중 → 로딩 상태. - 실행 중 → 라이브 화면.
 * - 멈춤/삭제됨 → 빈 상태.
 */

const LIVE_STATES = new Set(['running', 'unresponsive', 'resuming']);

/** 링크는 15분짜리라 그 전에 새로 민다. */
const LINK_REFRESH_MS = 12 * 60_000;

const ACTIVITY_LABEL: Record<string, string> = {
  waiting: '사용자를 기다리는 중입니다.',
  control: '사용자가 브라우저를 조작하고 있습니다.',
  captcha_solving: '보안 문자를 푸는 중입니다.',
  captcha_solved: '보안 문자를 해결했습니다.',
  captcha_failed: '보안 문자 해결에 실패했습니다.',
  page: '페이지를 보고 있습니다.',
};

export function AgentBrowserTab({
  projectId,
  sessionId,
}: {
  projectId: string;
  sessionId?: string | null;
}) {
  const browserQuery = useSessionBrowser(projectId, sessionId ?? null, {
    enabled: Boolean(sessionId),
  });
  const mintLink = useSessionBrowserLiveLink(projectId, sessionId ?? '');
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const browser = browserQuery.data?.browser ?? null;
  const live = !!browser && LIVE_STATES.has(browser.state);

  const mint = useCallback(async () => {
    if (!sessionId) return;
    try {
      const link = await mintLink.mutateAsync('view');
      if (!mountedRef.current) return;
      setFrameUrl(link.url);
      setLinkError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setLinkError(err instanceof Error ? err.message : '링크를 만들지 못했습니다.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, sessionId]);

  // 브라우저가 살아 있고 화면이 없을 때 링크를 민다. 죽으면 화면을 버린다.
  useEffect(() => {
    if (!live) {
      setFrameUrl(null);
      return;
    }
    if (!frameUrl) void mint();
  }, [live, frameUrl, mint]);

  // 링크 만료 전에 새로 민다.
  useEffect(() => {
    if (!live || !frameUrl) return;
    const timer = window.setInterval(() => void mint(), LINK_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [live, frameUrl, mint]);

  if (!sessionId) {
    return (
      <PanelEmptyState
        title="선택된 대화가 없습니다."
        hint="대화를 선택하면 에이전트 브라우저 화면이 여기에 표시됩니다."
      />
    );
  }

  if (browserQuery.isLoading) {
    return <PanelLoadingState label="브라우저 상태를 불러오는 중입니다." />;
  }

  if (browserQuery.isError) {
    return (
      <PanelErrorState
        title="브라우저 상태를 불러오지 못했습니다."
        message={browserQuery.error instanceof Error ? browserQuery.error.message : undefined}
        onRetry={() => void browserQuery.refetch()}
      />
    );
  }

  if (!browser) {
    return (
      <PanelEmptyState
        title="브라우저가 아직 실행되지 않았습니다."
        hint="에이전트가 웹페이지를 열면 여기에 화면이 표시됩니다."
      />
    );
  }

  if (browser.state === 'starting') {
    return <PanelLoadingState label="브라우저를 시작하는 중입니다." />;
  }

  if (!live) {
    return (
      <PanelEmptyState
        title="브라우저가 멈춰 있습니다."
        hint="에이전트가 브라우저를 다시 열면 여기에 화면이 표시됩니다."
      />
    );
  }

  const activity = browser.activity
    ? (ACTIVITY_LABEL[browser.activity.kind] ?? browser.activity.text)
    : '브라우저 실행 중입니다.';

  return (
    <div className="flex h-full flex-col gap-2">
      <p className="text-muted-foreground shrink-0 px-1 text-xs">{activity}</p>
      {linkError ? (
        <PanelErrorState
          title="브라우저 화면을 열지 못했습니다."
          message={linkError}
          onRetry={() => void mint()}
        />
      ) : !frameUrl ? (
        <PanelLoadingState label="브라우저 화면을 여는 중입니다." />
      ) : (
        <iframe
          key={frameUrl}
          src={frameUrl}
          title="에이전트 브라우저 화면"
          className="min-h-0 w-full flex-1 border-0"
          allow="clipboard-read; clipboard-write; fullscreen"
          referrerPolicy="no-referrer"
        />
      )}
    </div>
  );
}
