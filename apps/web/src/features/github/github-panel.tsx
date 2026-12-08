'use client';

/**
 * GitHub 연동 한 화면 패널 (`apps/web/src/features/github/github-panel.tsx`).
 *
 * 순서: 1 GitHub App 연결 확인 → 2 저장소 선택 → 3 브랜치 선택/만들기 →
 * 4 커밋 → 5 PR 만들기. 한 화면에서 이어진다.
 *
 * 연결하는 API는 이미 있는 것만 쓴다 (`@kortix/sdk` 경유, raw fetch 없음):
 * - 설치 상태: `GET /workspaces/github/installations`
 *   (`listGitHubInstallations`, `apps/api/src/projects/routes/github-installations.ts`)
 * - 저장소 목록: `GET /workspaces/github/repositories`
 *   (`listGitHubRepositories`, `apps/api/src/projects/routes/github-repositories.ts`)
 * - 브랜치 목록: `GET /workspaces/github/repository-branches`
 *   (`listGitHubRepositoryBranches`, 같은 파일)
 *
 * 아직 없는 기능은 버튼을 비활성화하고 "미구현"으로 표시한다. 새로 API를
 * 만들지 않는다:
 * - 브랜치 만들기: 서버 라이브 함수만 있음
 *   (`createBranchRef`, `apps/api/src/projects/github-repositories.ts`).
 *   노출하는 HTTP 라우트 없음.
 * - 커밋: 서버 라이브 함수만 있음 (`commitFiles`, 같은 파일).
 *   노출하는 HTTP 라우트 없음.
 * - PR 만들기: 라우트도 라이브 함수도 없음.
 *   (`apps/api/src/projects/github-app.ts` 주석: `pull_requests` 권한은
 *   매니페스트에 미리 요청만 해 두고, 호출하는 라우트는 없음.)
 *
 * 비밀값 규칙: GitHub 토큰·설치 토큰을 화면에 절대 노출하지 않는다.
 * 토큰은 서버가 환경변수·Secret으로만 처리한다. 이 파일은 토큰을
 * 읽지도, 보여주지도, 보내지도 않는다.
 *
 * 마운트 예 (워크스페이스 Git 설정 탭 등, accountId를 아는 곳에서):
 *   <GitHubPanel accountId={accountId} />
 */

import { useState } from 'react';

import { Button } from '@kortix/ui/button';
import { Input } from '@kortix/ui/input';
import { Badge } from '@kortix/ui/badge';
import { Alert, AlertDescription } from '@kortix/ui/alert';
import { Skeleton } from '@kortix/ui/skeleton';
import {
  listGitHubInstallations,
  listGitHubRepositories,
  listGitHubRepositoryBranches,
  type GitHubRepository,
} from '@kortix/sdk';
import { useQuery } from '@tanstack/react-query';

const STEPS = ['연결', '저장소 선택', '브랜치', '커밋', 'PR 만들기'] as const;

export function GitHubPanel({ accountId }: { accountId: string }) {
  const [installationId, setInstallationId] = useState<string | null>(null);
  const [repoFullName, setRepoFullName] = useState<string | null>(null);
  const [repoSearch, setRepoSearch] = useState('');
  const [baseBranch, setBaseBranch] = useState<string | null>(null);
  const [newBranchName, setNewBranchName] = useState('');
  const [commitFilePath, setCommitFilePath] = useState('');
  const [commitMessage, setCommitMessage] = useState('');
  const [commitContent, setCommitContent] = useState('');
  const [prTitle, setPrTitle] = useState('');
  const [prBody, setPrBody] = useState('');

  const installationsQuery = useQuery({
    queryKey: ['github-installations', accountId],
    queryFn: () => listGitHubInstallations(accountId),
  });

  const installations = installationsQuery.data?.installations ?? [];
  const installed = installations.filter((item) => item.installed);
  const selectedInstallation =
    installed.find((item) => item.installation_id === installationId) ??
    installed[0] ??
    null;
  const selectedInstallationId = selectedInstallation?.installation_id ?? null;
  const installUrl = installationsQuery.data?.install_url ?? null;

  const repositoriesQuery = useQuery({
    queryKey: ['github-repositories', accountId, selectedInstallationId, repoSearch],
    queryFn: () =>
      listGitHubRepositories(accountId, selectedInstallationId, {
        search: repoSearch.trim() || undefined,
      }),
    enabled: selectedInstallationId !== null,
  });

  const repositories = repositoriesQuery.data?.repositories ?? [];
  const selectedRepo: GitHubRepository | null =
    repositories.find((repo) => repo.full_name === repoFullName) ?? null;

  const branchesQuery = useQuery({
    queryKey: ['github-repository-branches', accountId, selectedInstallationId, repoFullName],
    queryFn: () =>
      listGitHubRepositoryBranches(accountId, selectedInstallationId!, repoFullName!),
    enabled: selectedInstallationId !== null && repoFullName !== null,
  });

  const branches = branchesQuery.data?.branches ?? [];
  const defaultBranch =
    branchesQuery.data?.default_branch ?? selectedRepo?.default_branch ?? null;
  const selectedBaseBranch = baseBranch ?? defaultBranch;

  const currentStep = !selectedInstallationId ? 1 : !repoFullName ? 2 : 3;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">GitHub 연동</h2>
        <p className="text-sm text-muted-foreground">
          저장소 선택부터 브랜치 만들기, 커밋, PR 만들기까지 한 화면에서 이어서 진행합니다.
        </p>
      </div>

      <ol className="flex flex-wrap gap-2" aria-label="진행 단계">
        {STEPS.map((label, index) => {
          const step = index + 1;
          const done = step < currentStep;
          const active = step === currentStep;
          return (
            <li key={label}>
              <Badge variant={active ? 'default' : done ? 'secondary' : 'outline'}>
                {step}. {label}
              </Badge>
            </li>
          );
        })}
      </ol>

      {/* 1단계: GitHub App 연결 확인 */}
      <section aria-label="1단계: GitHub 연결" className="space-y-3 rounded-lg border p-4">
        <h3 className="font-medium">1. GitHub 연결</h3>
        {installationsQuery.isPending ? (
          <Skeleton className="h-8 w-full" />
        ) : installationsQuery.isError ? (
          <Alert>
            <AlertDescription>
              GitHub 연결 상태를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.
            </AlertDescription>
          </Alert>
        ) : installed.length === 0 ? (
          <div className="space-y-3">
            <Alert>
              <AlertDescription>
                연결된 GitHub App 설치가 없습니다. 먼저 GitHub App을 설치해 주세요.
              </AlertDescription>
            </Alert>
            {installUrl ? (
              <Button asChild>
                <a href={installUrl} target="_blank" rel="noreferrer">
                  GitHub App 설치하기
                </a>
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              연결된 설치: {selectedInstallation?.owner_login ?? '알 수 없음'}
            </p>
            {installed.length > 1 ? (
              <div className="flex flex-wrap gap-2">
                {installed.map((item) => (
                  <Button
                    key={item.installation_id ?? item.owner_login}
                    variant={
                      item.installation_id === selectedInstallationId
                        ? 'default'
                        : 'outline'
                    }
                    size="sm"
                    onClick={() => {
                      setInstallationId(item.installation_id);
                      setRepoFullName(null);
                      setBaseBranch(null);
                    }}
                  >
                    {item.owner_login ?? item.installation_id}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* 2단계: 저장소 선택 */}
      <section aria-label="2단계: 저장소 선택" className="space-y-3 rounded-lg border p-4">
        <h3 className="font-medium">2. 저장소 선택</h3>
        {selectedInstallationId === null ? (
          <p className="text-sm text-muted-foreground">
            먼저 GitHub App을 연결해 주세요.
          </p>
        ) : (
          <>
            <Input
              value={repoSearch}
              onChange={(event) => setRepoSearch(event.target.value)}
              placeholder="저장소 검색 (예: my-repo)"
              aria-label="저장소 검색"
            />
            {repositoriesQuery.isPending ? (
              <Skeleton className="h-8 w-full" />
            ) : repositoriesQuery.isError ? (
              <Alert>
                <AlertDescription>
                  저장소 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.
                </AlertDescription>
              </Alert>
            ) : repositories.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                표시할 저장소가 없습니다. 설치 시 선택한 저장소 범위를 확인해 주세요.
              </p>
            ) : (
              <ul className="space-y-2">
                {repositories.map((repo) => (
                  <li key={repo.full_name}>
                    <Button
                      variant={repo.full_name === repoFullName ? 'default' : 'outline'}
                      className="h-auto w-full justify-start whitespace-normal text-left"
                      onClick={() => {
                        setRepoFullName(repo.full_name);
                        setBaseBranch(null);
                      }}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {repo.full_name}
                          {repo.private ? ' (비공개)' : ''}
                        </span>
                        {repo.description ? (
                          <span className="block truncate text-xs font-normal opacity-80">
                            {repo.description}
                          </span>
                        ) : null}
                      </span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {/* 3단계: 브랜치 */}
      <section aria-label="3단계: 브랜치" className="space-y-3 rounded-lg border p-4">
        <h3 className="font-medium">
          3. 브랜치 <Badge variant="outline">브랜치 만들기 미구현</Badge>
        </h3>
        {repoFullName === null ? (
          <p className="text-sm text-muted-foreground">먼저 저장소를 선택해 주세요.</p>
        ) : (
          <>
            {branchesQuery.isPending ? (
              <Skeleton className="h-8 w-full" />
            ) : branchesQuery.isError ? (
              <Alert>
                <AlertDescription>
                  브랜치 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.
                </AlertDescription>
              </Alert>
            ) : (
              <div className="flex flex-wrap gap-2">
                {branches.map((branch) => (
                  <Button
                    key={branch.name}
                    variant={branch.name === selectedBaseBranch ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setBaseBranch(branch.name)}
                  >
                    {branch.name}
                    {branch.protected ? ' (보호됨)' : ''}
                  </Button>
                ))}
              </div>
            )}
            <div className="space-y-2">
              <Input
                value={newBranchName}
                onChange={(event) => setNewBranchName(event.target.value)}
                placeholder="새 브랜치 이름 (예: feature/my-change)"
                aria-label="새 브랜치 이름"
                disabled
              />
              <Button disabled>브랜치 만들기</Button>
              <p className="text-sm text-muted-foreground">
                미구현: 새 브랜치를 만드는 서버 API가 아직 없습니다. 기준 브랜치(
                {selectedBaseBranch ?? '선택 안 됨'})에서 만드는 기능은 API가
                추가된 뒤 연결됩니다.
              </p>
            </div>
          </>
        )}
      </section>

      {/* 4단계: 커밋 */}
      <section aria-label="4단계: 커밋" className="space-y-3 rounded-lg border p-4">
        <h3 className="font-medium">
          4. 커밋 <Badge variant="outline">미구현</Badge>
        </h3>
        {repoFullName === null ? (
          <p className="text-sm text-muted-foreground">먼저 저장소를 선택해 주세요.</p>
        ) : (
          <>
            <Input
              value={commitFilePath}
              onChange={(event) => setCommitFilePath(event.target.value)}
              placeholder="파일 경로 (예: README.md)"
              aria-label="커밋할 파일 경로"
              disabled
            />
            <Input
              value={commitMessage}
              onChange={(event) => setCommitMessage(event.target.value)}
              placeholder="커밋 메시지"
              aria-label="커밋 메시지"
              disabled
            />
            <textarea
              value={commitContent}
              onChange={(event) => setCommitContent(event.target.value)}
              placeholder="파일 내용"
              aria-label="커밋할 파일 내용"
              rows={4}
              disabled
              className="w-full rounded-md border px-3 py-2 text-sm disabled:opacity-50"
            />
            <Button disabled>커밋하기</Button>
            <p className="text-sm text-muted-foreground">
              미구현: 파일을 커밋하는 서버 API가 아직 없습니다. 대상 저장소(
              {repoFullName}) · 기준 브랜치({selectedBaseBranch ?? '선택 안 됨'})는
              위에서 선택한 값이 그대로 쓰입니다.
            </p>
          </>
        )}
      </section>

      {/* 5단계: PR 만들기 */}
      <section aria-label="5단계: PR 만들기" className="space-y-3 rounded-lg border p-4">
        <h3 className="font-medium">
          5. PR 만들기 <Badge variant="outline">미구현</Badge>
        </h3>
        {repoFullName === null ? (
          <p className="text-sm text-muted-foreground">먼저 저장소를 선택해 주세요.</p>
        ) : (
          <>
            <Input
              value={prTitle}
              onChange={(event) => setPrTitle(event.target.value)}
              placeholder="PR 제목"
              aria-label="PR 제목"
              disabled
            />
            <textarea
              value={prBody}
              onChange={(event) => setPrBody(event.target.value)}
              placeholder="PR 설명"
              aria-label="PR 설명"
              rows={4}
              disabled
              className="w-full rounded-md border px-3 py-2 text-sm disabled:opacity-50"
            />
            <p className="text-sm text-muted-foreground">
              대상: {repoFullName} · 기준 브랜치: {selectedBaseBranch ?? '선택 안 됨'}
            </p>
            <Button disabled>PR 만들기</Button>
            <p className="text-sm text-muted-foreground">
              미구현: PR을 만드는 서버 API가 아직 없습니다. GitHub App 매니페스트에는
              PR 권한이 미리 요청되어 있어, API가 추가되면 바로 연결할 수 있습니다.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
