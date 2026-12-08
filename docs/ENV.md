# 환경변수 목록 (개인용 포크)

이름과 설명만 정리한다. **값은 절대 적지 않는다.**
모든 이름은 `apps/api/src/config.ts`에서 확인한 실제 스키마 키이다.
상세 기본값·파생 규칙은 해당 파일의 주석을 본다.

> 주의: 이 문서는 `docs/` 아래에 있다. 상류 저장소의 `AGENTS.md`는
> `docs/` 트리를 금지하고 `tests/unit/no-docs-tree.test.ts`가 이를 검사한다.
> 개인용 포크의 지시로 예외를 두어 작성했다. 상류에 합칠 때는 이 파일을
> 옮기거나 삭제해야 한다.

## 확인 상태 (2026-12-08, 커밋 `3d2e6b68` 기준)

아래 표의 모든 이름은 `apps/api/src/config.ts`에서 `grep`으로 확인했다
(각 이름 2회 이상 등장, `LLM_GATEWAY_DEFAULT_MODEL` 기본값
`google/gemini-2.5-flash` 포함). 단, `KORTIX_PUBLIC_BACKEND_URL`은
**미확인**이다 — `apps/api/src/config.ts`에 없고 웹 측 변수이다
(`infra/openshift/web.yaml` 56행 주석, `apps/web/src/lib/env-config.test.ts`에서
참조 확인). API 목록에는 포함하지 않는다.

## 개인용 포크 핵심

| 이름 | 필수 | 설명 |
| --- | --- | --- |
| `ACCESS_TOKEN` | 선택 | 공개 주소 보호용 공유 토큰. 미설정 시 로컬 전용 모드(모든 요청 통과). 설정 시 `Authorization: Bearer <토큰>` 또는 `access_token` 쿠키가 일치해야 통과, 그 외 401. (`apps/api/src/middleware/access-token.ts`) |
| `KORTIX_BILLING_INTERNAL_ENABLED` | 권장 | `false`로 설정. 과금(내부 빌링 게이트)을 끈다. `true`면 `/v1/setup/*`가 숨겨지는 등 클라우드 과금 동작이 켜진다. (`apps/api/src/config.ts`) |
| `LLM_GATEWAY_DEFAULT_MODEL` | 선택 | 기본 모델. 기본값 `google/gemini-2.5-flash`. |

## LLM 키 (게이트웨이)

게이트웨이는 환경변수로 받은 키를 사용한다. 기본은 Gemini.
(`apps/api/src/llm-gateway/credentials/gateway-keys.ts`)

| 이름 | 설명 |
| --- | --- |
| `GEMINI_API_KEY` | Gemini 기본 무료 키. |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Gemini 키의 다른 이름. `GEMINI_API_KEY`와 같은 계열로 취급된다. |
| `GOOGLE_API_KEY` | Gemini 키의 또 다른 이름. 같은 계열로 취급된다. |
| `GROQ_API_KEY` | Groq 키 (선택). |
| `OPENROUTER_API_KEY` | OpenRouter 키 (선택). |
| `OPENAI_API_KEY` | OpenAI 키 (선택). 2026-12-09부터 게이트웨이가 다른 키와 같이 읽는다. |
| `ANTHROPIC_API_KEY` | Anthropic 키 (선택). |
| `XAI_API_KEY` | xAI(Grok) 키 (선택). |
| `MISTRAL_API_KEY` | Mistral 키 (선택). |
| `DEEPINFRA_API_KEY` | DeepInfra 키 (선택). |
| `COHERE_API_KEY` | Cohere 키 (선택). |
| `BUILTIN_AI_API_KEY` | 내장 AI 엔드포인트 키. OpenAI 호환 엔드포인트의 키 이름(`OPENAI_API_KEY`)으로도 쓰인다. |
| `BUILTIN_AI_BASE_URL` | 내장 AI 엔드포인트 주소(예: 사내 게이트웨이·vLLM). 설정하면 OpenAI 호환 호출이 공용 API 대신 이 주소로 간다(`llm-gateway/models/provider-registry.ts`). |
| `BUILTIN_AI_MODEL` | 내장 AI 기본 모델(`provider/model`). 설정하면 `LLM_GATEWAY_DEFAULT_MODEL`을 덮어쓴다(개인용 기본 모델). |

## 아무 LLM 키 하나로 바로 쓰기 (2026-12-09)

`PLATINUM_API_KEY` 없이 동작한다. 위 키 중 **하나**와 그 제공자의
모델 이름만 있으면 게이트웨이가 그 키로 호출한다.

- Gemini 키만 있으면 아무것도 더 설정하지 않아도 된다
  (`LLM_GATEWAY_DEFAULT_MODEL` 기본값이 `google/gemini-2.5-flash`).
- 다른 제공자 키만 있으면 모델을 그 제공자로 맞춘다:
  `LLM_GATEWAY_DEFAULT_MODEL=openai/gpt-4.1-mini`, `groq/…`,
  `anthropic/claude-sonnet-4-5` 등. 또는 `BUILTIN_AI_MODEL`로 같은 일을 한다.
- 키는 DB 시크릿(Models 화면)이 먼저고, DB에 없을 때 환경변수를 쓴다
  (`gateway-keys.ts`). 환경변수 키는 배포 전체에 적용된다.
- 기본 모델의 제공자에 키가 없으면 게이트웨이는 `provider_not_connected`로
  거절하고 그 제공자 이름을 밝힌다. 조용히 다른 유료 경로로 넘어가지 않는다.

## 기존 필수값 (상류 스키마 유지)

| 이름 | 필수 | 설명 |
| --- | --- | --- |
| `DATABASE_URL` | 필수 | PostgreSQL 연결 URL. |
| `SUPABASE_URL` | 필수 | Supabase 프로젝트 URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | 필수 | Supabase 서비스 역할 키. |
| `SUPABASE_ANON_KEY` | 선택 | Supabase anon 키. |
| `API_KEY_SECRET` | 필수 | API 키 해시용 비밀값. 없으면 API 키 해시가 실패한다. |
| `API_KEY_SECRET_PREVIOUS` | 선택 | 이전 `API_KEY_SECRET` (로테이션용). |

## 검색·외부 서비스 (선택)

| 이름 | 설명 |
| --- | --- |
| `TAVILY_API_KEY` | Tavily 웹 검색 키. |
| `SERPER_API_KEY` | Serper 웹 검색 키. |
| `FIRECRAWL_API_KEY` | Firecrawl 크롤링 키. |
| `STAAN_API_KEY` | Staan 키. |

## 메시징·기타 (선택)

| 이름 | 설명 |
| --- | --- |
| `RESEND_API_KEY` | Resend 메일 발송 키 (관리 팀 키 겸 트랜잭션 발송자). |
| `TELNYX_API_KEY` / `TELNYX_PUBLIC_KEY` | Telnyx 전화/SMS 키. |
| `DISCORD_PUBLIC_KEY` | Discord 상호작용 검증용 공개 키. |
| `IMESSAGE_PROVIDER_API_KEY` | iMessage 제공자 키. |
| `EXPO_ACCESS_TOKEN` | Expo 푸시용 토큰. (`ACCESS_TOKEN`과 별개이다.) |
| `PLATINUM_API_KEY` | Platinum 클라우드 샌드박스 API 키. |
| `PLATINUM_INFERENCE_API_KEY` | Platinum 추론 API 키. |
| `STRIPE_SECRET_KEY` | Stripe 비밀 키. 개인용 포크에서는 결제 제거 대상이라 사용하지 않는다. |

## OpenShift Secret 이름

`infra/openshift/` 매니페스트가 참조하는 Secret 이름 (값이 아니라 이름만):

| Secret | 용도 |
| --- | --- |
| `kortix-api-secrets` | API용 (`infra/openshift/api.yaml`의 `secretKeyRef` 주석 참조) |
| `kortix-gateway-secrets` | LLM 게이트웨이용 (`infra/openshift/llm-gateway.yaml`의 `secretKeyRef` 주석 참조) |
