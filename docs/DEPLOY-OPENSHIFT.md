# OpenShift 배포 가이드 (개인용 포크)

대상: 이 포크(`personal/no-auth` 브랜치)를 OpenShift에 배포하는 순서.
매니페스트: `infra/openshift/` (`api.yaml`, `web.yaml`, `llm-gateway.yaml`).
라이브 OpenShift 배포(`enuehak-dev`)는 절대 건드리지 않는다.

> 주의: 이 문서는 `docs/` 아래에 있다. 상류 저장소의 `AGENTS.md`는
> `docs/` 트리를 금지하고 `tests/unit/no-docs-tree.test.ts`가 이를 검사한다.
> 개인용 포크의 지시로 예외를 두어 작성했다. 상류에 합칠 때는 이 파일을
> 옮기거나 삭제해야 한다.

## 전제 조건

- `oc` CLI 로그인 완료 (배포 대상 클러스터·프로젝트 접근 권한 보유)
- 이미지 레지스트리 접근 권한 (내부 레지스트리 또는 외부 레지스트리)
- Secret 값은 **이 문서·커밋·로그에 절대 적지 않는다**. 아래 명령의
  `<...>` 플레이스홀더를 실제 값으로 바꿔서 셸에서만 입력한다.

## 1. 프로젝트 생성

```bash
oc new-project <namespace>
```

매니페스트의 네임스페이스는 `kortix`가 플레이스홀더이다.
`<namespace>`를 실제 프로젝트 이름으로 바꿔 적용한다.

## 2. Secret 생성

매니페스트는 `kortix-api-secrets`와 `kortix-gateway-secrets` Secret을 참조한다.
값은 명령어에 직접 적지 말고, 셸 변수 또는 파일에서 읽어 넣는다.

```bash
# API용 Secret (값은 플레이스홀더 — 실제 값으로 교체)
oc create secret generic kortix-api-secrets \
  --from-literal=ACCESS_TOKEN='<공유 토큰>' \
  --from-literal=GEMINI_API_KEY='<Gemini 키>' \
  --from-literal=DATABASE_URL='<데이터베이스 URL>' \
  --from-literal=SUPABASE_URL='<Supabase URL>' \
  --from-literal=SUPABASE_SERVICE_ROLE_KEY='<Supabase 서비스 키>' \
  --from-literal=API_KEY_SECRET='<API 키 해시용 비밀값>'

# LLM 게이트웨이용 Secret
oc create secret generic kortix-gateway-secrets \
  --from-literal=GEMINI_API_KEY='<Gemini 키>'
```

필수·선택 환경변수 전체 목록은 [ENV.md](ENV.md)를 본다.
매니페스트 안의 `secretKeyRef` 블록은 현재 주석 처리되어 있다.
적용 전에 `infra/openshift/api.yaml`과 `infra/openshift/llm-gateway.yaml`의
주석을 풀어 Secret 이름을 연결한다.

## 3. 이미지 빌드·푸시

루트리스 Dockerfile 3개 (`apps/api/Dockerfile`, `apps/web/Dockerfile`,
`apps/llm-gateway/Dockerfile`)를 빌드한다. 모두 포트 8080, 임의 UID로
실행된다. `docker build`는 무거운 작업이라 램 여유가 있을 때 실행한다.

```bash
# API
docker build --build-arg SERVICE=apps/api -f apps/api/Dockerfile \
  -t <registry>/<namespace>/kortix-api:rootless .

# LLM 게이트웨이
docker build -f apps/llm-gateway/Dockerfile \
  -t <registry>/<namespace>/kortix-gateway:rootless .

# 웹 (호스트 빌드 선행 필요)
cd apps/web && NEXT_OUTPUT=standalone pnpm run build && cd ../..
docker build -f apps/web/Dockerfile \
  -t <registry>/<namespace>/kortix-frontend:rootless .

# 푸시
docker push <registry>/<namespace>/kortix-api:rootless
docker push <registry>/<namespace>/kortix-gateway:rootless
docker push <registry>/<namespace>/kortix-frontend:rootless
```

## 4. 매니페스트 적용

```bash
# 이미지 참조를 빌드한 이미지로 교체한 뒤 적용
# (매니페스트의 kortix/*:latest는 플레이스홀더다)
oc apply -n <namespace> -f infra/openshift/
```

적용 대상:

| 파일 | 리소스 | 비고 |
| --- | --- | --- |
| `infra/openshift/api.yaml` | Deployment + Service + Route (`kortix-api`, 8080) | 헬스 `/health/ready` |
| `infra/openshift/web.yaml` | Deployment + Service + Route (`kortix-web`, 8080) | 헬스 `/` |
| `infra/openshift/llm-gateway.yaml` | Deployment + Service (`kortix-llm-gateway`, 8080) | Route 없음 (내부 전용), 헬스 `/health` |

공통 규칙: `runAsNonRoot: true`, `runAsUser` 미지정(SCC가 UID 주입),
`readOnlyRootFilesystem`은 api·gateway만 `true` (web은 `false` —
진입점이 번들을 `sed -i`로 고치고 Next.js가 `.next`에 캐시를 쓴다).
자세한 내용은 `infra/openshift/README.md`를 본다.

## 5. 확인 방법

```bash
# Pod 상태
oc get pods -n <namespace>

# Route 주소 확인
oc get routes -n <namespace>

# 헬스 체크 (Route 주소는 위 명령으로 확인)
curl -s https://<api-route-host>/health/ready
curl -s https://<web-route-host>/
curl -s http://kortix-llm-gateway:8080/health   # 클러스터 내부에서만

# ACCESS_TOKEN이 설정된 경우 API 호출은 토큰 필요
curl -s -H "Authorization: Bearer <공유 토큰>" \
  https://<api-route-host>/v1/health
```

## 6. 문제 해결

| 증상 | 확인 |
| --- | --- |
| Pod이 `CrashLoopBackOff` | `oc logs -n <namespace> <pod>` — Secret 누락·필수 환경변수 누락이 흔한 원인 |
| Route 503 "Application is not available" | Deployment replicas가 0인지 확인: `oc get deploy -n <namespace>` |
| API 401 | `ACCESS_TOKEN`이 Secret과 요청 헤더에서 일치하는지 확인 |
| 웹이 API에 닿지 않음 | `KORTIX_PUBLIC_BACKEND_URL`이 API Route 주소를 가리키는지 확인 (`infra/openshift/web.yaml` 주석 참조) |

## 검증 상태

확인됨 (2026-12-08, `ls`·`grep`으로 확인):

- 매니페스트 3종 모두 존재: `infra/openshift/api.yaml`, `web.yaml`,
  `llm-gateway.yaml` (+ `infra/openshift/README.md` 존재).
- `secretKeyRef` 주석 확인: `api.yaml` 60행, `llm-gateway.yaml` 58행에
  주석 처리된 `secretKeyRef` 있음 (`kortix-api-secrets`,
  `kortix-gateway-secrets` 이름 확인).
- 루트리스 Dockerfile 3개 존재: `apps/api/Dockerfile`,
  `apps/web/Dockerfile`, `apps/llm-gateway/Dockerfile`.
- `KORTIX_PUBLIC_BACKEND_URL`은 `apps/api/src/config.ts`에 없음 (미확인 —
  웹 측 변수, `infra/openshift/web.yaml` 56행 주석 참조). API Secret
  목록([ENV.md](ENV.md))에는 포함하지 않는다.

미확인 (여전히 미실행):

- `kubectl apply --dry-run=client -f infra/openshift/` 미실행 (클러스터 접근 없음).
- `docker build` 미실행 (VM 램 부족). 램 확보 후 `infra/openshift/README.md`의
  명령으로 빌드하고, 임의 UID로 실행해 검증한다:
  `docker run --rm -u 12345:0 -p 8080:8080 <image>`.
- 이 문서는 어떤 클러스터에도 적용해 보지 않았다.
