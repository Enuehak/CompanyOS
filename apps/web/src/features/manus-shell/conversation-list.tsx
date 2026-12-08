'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';

import { newSessionHref, uiRoutes } from '@kortix/ui';
import { Button } from '@kortix/ui/button';
import {
  getSessionDisplayTitle,
  sessionLastActivityAt,
  shortRelative,
} from '@kortix/ui/session/actions/project-session-list-helpers';
import { ProjectSessionList } from '@kortix/ui/workspace';
import type { ProjectSession } from '@kortix/sdk';
import { useProjectSessions } from '@kortix/sdk/react';

/**
 * Manus 셸 왼쪽 대화 목록 (워커 20).
 *
 * 기존 `ProjectSessionList`를 감싼다. 새 백엔드 API는 없다. 데이터는
 * 기존 세션 목록 훅(`useProjectSessions`, 서버 검색 `q`)을 그대로 쓴다.
 *
 * - 검색어 없음: `ProjectSessionList` 그대로. 날짜 그룹(오늘/어제/이번 주/
 *   이전)은 그 안의 기본 `activity` 그룹이 이미 나눈다.
 * - 검색어 있음: `q`로 서버 검색한 결과를 오늘/이번 주/이전 세 그룹으로
 *   나눠 간단한 링크 목록으로 보여준다. `ProjectSessionList`는 검색
 *   props가 없어서 검색 중에는 잠시 내려간다.
 * - 문구는 하드코딩 한국어다. 셸 파일과 같은 이유다(`ko` 로케일 없음).
 */

type DateGroupId = 'today' | 'week' | 'older';

const DATE_GROUP_LABEL: Record<DateGroupId, string> = {
  today: '오늘',
  week: '이번 주',
  older: '이전',
};

const DATE_GROUP_ORDER: DateGroupId[] = ['today', 'week', 'older'];

/** 검색 결과는 첫 페이지 50건만 본다. 사이드바 한 페이지와 같은 크기다. */
const SEARCH_PAGE_SIZE = 50;

function startOfDay(date: Date): Date {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
}

/** 세션의 날짜 그룹: 오늘 / 이번 주(오늘 제외 7일 안) / 이전. */
export function conversationDateGroup(session: ProjectSession, now = new Date()): DateGroupId {
  const activity = new Date(sessionLastActivityAt(session));
  if (Number.isNaN(activity.getTime())) return 'older';
  const todayStart = startOfDay(now).getTime();
  if (activity.getTime() >= todayStart) return 'today';
  const weekStart = todayStart - 7 * 24 * 60 * 60 * 1000;
  if (activity.getTime() >= weekStart) return 'week';
  return 'older';
}

/** 검색 결과를 날짜 그룹별로 나눈다. 각 그룹 안은 최근 활동 순이다. */
export function groupConversationsByDate(
  sessions: readonly ProjectSession[],
  now = new Date(),
): { id: DateGroupId; label: string; sessions: ProjectSession[] }[] {
  const byGroup = new Map<DateGroupId, ProjectSession[]>(
    DATE_GROUP_ORDER.map((id) => [id, []]),
  );
  for (const session of sessions) {
    byGroup.get(conversationDateGroup(session, now))?.push(session);
  }
  return DATE_GROUP_ORDER.filter((id) => (byGroup.get(id)?.length ?? 0) > 0).map((id) => ({
    id,
    label: DATE_GROUP_LABEL[id],
    sessions: byGroup.get(id) ?? [],
  }));
}

interface ConversationListProps {
  projectId: string;
}

export function ConversationList({ projectId }: ConversationListProps) {
  const [query, setQuery] = useState('');
  const trimmedQuery = query.trim();
  const searching = trimmedQuery.length > 0;

  // 검색어 있을 때만 서버 검색을 켠다. `keepPreviousData`는 키 입력마다
  // 목록이 비는 것을 막는다. 검색 중 `ProjectSessionList`는 내려간다.
  const searchResults = useProjectSessions(projectId, {
    parent: 'root',
    startedBy: 'me',
    q: searching ? trimmedQuery : undefined,
    limit: SEARCH_PAGE_SIZE,
    enabled: searching,
    keepPreviousData: true,
    refetchOnWindowFocus: false,
  });

  const groupedResults = useMemo(
    () => groupConversationsByDate(searchResults.sessions),
    [searchResults.sessions],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">대화 검색</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="대화 검색"
            aria-label="대화 검색"
            className="bg-background border-border w-full rounded-md border px-2.5 py-1.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
        <Button type="button" variant="outline" size="sm" asChild>
          <Link href={newSessionHref(projectId)}>새 대화</Link>
        </Button>
      </div>

      {searching ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-3">
          {searchResults.isLoading ? (
            <p className="text-muted-foreground px-2 py-2 text-sm">검색 중…</p>
          ) : searchResults.isError ? (
            <p className="text-muted-foreground px-2 py-2 text-sm">
              검색에 실패했습니다. 다시 시도해 주세요.
            </p>
          ) : groupedResults.length === 0 ? (
            <p className="text-muted-foreground px-2 py-2 text-sm">검색 결과가 없습니다.</p>
          ) : (
            groupedResults.map((group) => (
              <section key={group.id} aria-label={group.label} className="space-y-px">
                <h3 className="text-muted-foreground px-2 pt-2 pb-1 text-xs font-medium">
                  {group.label}
                </h3>
                {group.sessions.map((session) => (
                  <Link
                    key={session.session_id}
                    href={uiRoutes().session(projectId, session.session_id)}
                    className="hover:bg-accent flex h-8 items-center gap-2 rounded-md px-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {getSessionDisplayTitle(session)}
                    </span>
                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                      {shortRelative(sessionLastActivityAt(session))}
                    </span>
                  </Link>
                ))}
              </section>
            ))
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-3">
          <ProjectSessionList projectId={projectId} hideSpaces />
        </div>
      )}
    </div>
  );
}
