'use client';

/**
 * 에이전트 작업 패널이 함께 쓰는 빈 상태·로딩 상태·에러 상태.
 *
 * 문구는 하드코딩 한국어다. 앱의 정식 i18n 카탈로그(`translations/<locale>.json`)에
 * `ko` 로케일이 없어서(`src/i18n/catalog.mjs`의 locales는 en/de/it/zh/ja/pt/fr/es/sr,
 * 기본값 en) 한국어 기본 UI는 하드코딩이 유일한 방법이다. 셸
 * (`features/manus-shell/manus-three-column-shell.tsx`)과 같은 방식을 따른다.
 */

export function PanelEmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-start gap-1 px-1 py-6">
      <p className="text-sm font-medium">{title}</p>
      {hint ? <p className="text-muted-foreground text-sm">{hint}</p> : null}
    </div>
  );
}

export function PanelLoadingState({ label }: { label: string }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col items-start gap-1 px-1 py-6">
      <p className="text-sm font-medium">{label}</p>
      <p className="text-muted-foreground text-sm">잠시만 기다려 주세요.</p>
    </div>
  );
}

export function PanelErrorState({
  title,
  message,
  onRetry,
}: {
  title: string;
  message?: string;
  onRetry?: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col items-start gap-2 px-1 py-6">
      <p className="text-sm font-medium">{title}</p>
      {message ? <p className="text-muted-foreground text-sm">{message}</p> : null}
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md border px-2.5 py-1.5 text-sm"
        >
          다시 시도
        </button>
      ) : null}
    </div>
  );
}
