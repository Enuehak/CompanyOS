# 개인용 포크 (Personal Fork)

> 이 저장소는 [kortix-ai/CompanyOS](https://github.com/kortix-ai/CompanyOS) v0.18.3
> (커밋 `ea8cbad3`)를 **개인용 클라우드 코딩 에이전트**로 개조한 포크입니다.
> 아래 원본 README는 그대로 유지됩니다.

## 변경 요약

| 변경 | 내용 | 근거 |
| --- | --- | --- |
| 로그인 없음 | Supabase 로그인 제거. 모든 요청은 고정 단일 사용자 `owner`로 동작 | `apps/api/src/shared/owner.ts` |
| 공개 주소 보호 | `ACCESS_TOKEN` 환경변수 1개로 게이트. 미설정 시 로컬 전용 모드(모두 통과), 설정 시 `Authorization: Bearer <토큰>` 또는 `access_token` 쿠키 필요 | `apps/api/src/middleware/access-token.ts` |
| LLM 기본값 | 환경변수로 받은 무료 키 사용, 기본 모델 Gemini (`LLM_GATEWAY_DEFAULT_MODEL` 기본값 `google/gemini-2.5-flash`) | `apps/api/src/config.ts`, `apps/api/src/llm-gateway/credentials/gateway-keys.ts` |
| 결제·회사·팀 제거 | 내부 과금 게이트 비활성화 (`KORTIX_BILLING_INTERNAL_ENABLED=false`), 회사·팀·결제 관련 코드 제거 (아래 목록 — 백엔드 인증·Supabase·프론트 인증·결제·팀 확정) | `apps/api/src/config.ts` |
| Manus 스타일 UI | 3단 레이아웃(사이드바 · 채팅 · 에이전트 작업 패널) | `apps/web/src/features/manus-shell/manus-three-column-shell.tsx` |
| OpenShift 루트리스 | 임의 UID로 실행, 포트 8080, `runAsNonRoot: true` | `infra/openshift/` |

## 삭제한 파일 목록

### 확정 — 백엔드 인증 제거 (워커 2, 커밋 `3d2e6b68`, 삭제 25개 파일)

`git show --name-status --diff-filter=D 3d2e6b68`으로 확인. 삭제 모듈 전용 테스트 11개 포함.

| 삭제 파일 | 비고 |
| --- | --- |
| `apps/api/src/auth/headless.ts` | 617줄 |
| `apps/api/src/auth/gotrue.ts` | 155줄 |
| `apps/api/src/auth/email-cooldown.ts` | 57줄 |
| `apps/api/src/auth/send-email-hook/` 7개 (`app.ts`, `index.ts`, `payload.ts`, `payload.test.ts`, `routes.ts`, `templates.ts`, `templates.test.ts`) | 훅 전체 |
| `apps/api/src/shared/jwt-verify.ts`, `jwt-liveness.ts`, `jwt-verify-outcome.ts` | JWT 검증 |
| `apps/api/src/__tests__/` 삭제 모듈 전용 테스트 11개 (`unit-auth-headless`, `unit-auth-email-cooldown`, `unit-auth-logout-revocation`, `unit-auth-mfa`, `unit-auth-user-metadata`, `unit-gotrue-decoding`, `unit-jwt-alg-fallback`, `unit-jwt-es256-liveness`, `unit-jwt-hs256-local`, `integration-jwt-session-liveness`, `integration-refresh-replay`) |  |

대체: 고정 단일 사용자 `owner` (`apps/api/src/shared/owner.ts`), `ACCESS_TOKEN` 게이트 (`apps/api/src/middleware/access-token.ts`).

### 확정 — Supabase 정리 (워커 4, 커밋 `1d771391`)

| 삭제 | 비고 |
| --- | --- |
| `supabase/config.toml`의 `[auth]` 계열 9개 섹션 (69줄 삭제) | 현재 `config.toml`에 `[auth` 섹션 0개로 확인 |
| `supabase/templates/` 5개 (`confirmation.html`, `email_change.html`, `invite.html`, `magic_link.html`, `recovery.html`) + `templates_test.go` | 디렉터리는 비어 있음 |
| `self-host/assets/supabase/docker-compose.yml`의 auth 서비스 (153줄 삭제) | compose 나머지 서비스는 유지 |
| `packages/db/src/schema/kortix.ts`에 owner RLS 12줄 추가 | 삭제가 아니라 추가 |

주의: `supabase/` 스택 전체가 삭제된 것은 아니다. auth만 제거했고 rest·realtime·storage·meta·studio·db·Kong·MinIO는 아직 남아 있다.

### 확정 — 프론트 인증 제거 (워커 3, 커밋 `193baacf`, 삭제 123개 파일)

`git show --name-status --diff-filter=D 193baacf`으로 확인.

| 삭제 파일 | 비고 |
| --- | --- |
| `apps/web/src/app/[locale]/(auth)/` 로그인·회원가입·비밀번호 재설정·전화 인증 페이지 37건 |  |
| `apps/web/src/lib/auth/` 인증 라이브러리 38건 |  |
| `apps/web/src/app/(auth)/` + `apps/web/src/app/(system)/api/auth/` 인증 API 라우트 20건 | 콜백·세션·OTP·비밀번호·MFA·sign-out |
| `apps/web/src/features/auth/` 11건 (`google-signin.tsx`, `kortix-auth-frame.tsx`, signup-wizard, phone-verification) |  |
| `apps/web/src/lib/supabase/` 9건 |  |
| 기타 8건 (`hooks/account` 2건, `config/sign-in-paths-redirect.test.ts`, `features/providers` 1건, `features/workspace/settings/tabs` 1건, `src` 루트 3건) |  |

### 확정 — 결제·팀 제거 (워커 11, 커밋 `475f619d`, 삭제 117개 파일)

`git show --name-status --diff-filter=D 475f619d`으로 확인.

| 삭제 파일 | 비고 |
| --- | --- |
| `apps/web/src/features/billing/` 결제 UI 83건 (cost-explorer 25건 포함) |  |
| `apps/web/src/features/accounts/settings/` 결제·거래 탭 (`billing-tab.tsx`, `transactions-tab.tsx` 등) 4건 |  |
| `apps/web/src/features/workspace/settings/tabs/` 결제·플랜 탭 (`credits-tab.tsx`, `plan-tab.tsx` 등) 3건 | `(app)/settings/` 라우트 파일 자체는 남아 있다 |
| `apps/web/src/app/[locale]/(app)/checkout/page.tsx`, `redeem/page.tsx`, `invites/[inviteId]/page.tsx`, `workspaces/[id]/(capabilities)/members/page.tsx` |  |
| `apps/web/src/app/[locale]/(public)/(marketing)/pricing/page.tsx` + `features/marketing/pricing/` 가격 페이지 2건 |  |
| `apps/web/src/app/[locale]/admin/accounts/` 계정 관리 페이지 7건 + `admin/credit-codes/page.tsx` |  |
| `apps/web/src/components/iam/enterprise-upsell.tsx` (+ 테스트) |  |
| `apps/api/src/accounts/core/` 팀 라우트 (`members.ts`, `invites.ts`, `member-role-write.ts`) |  |
| `apps/api/src/accounts/iam/` 팀·Enterprise 라우트 (`sso.ts`, `sso-provisioning.ts`, `scim-tokens.ts`, `enterprise-demo.ts`) | 삭제 라우트는 `retired.ts`에 410으로 등록됨 |
| `apps/api/src/__tests__/` 팀·게이트 전용 테스트 4건 (`unit-iam-entitlement-gates`, `unit-members-userid-param`, `unit-sso-enforce-sign-out`, `unit-sso-provisioning`) |  |

주의: `apps/api/src/billing/` (과금 게이트·지갑·장부 서비스)는 삭제되지 않았다. 파일은 유지되고 게이트만 항상 허용으로 바뀌었다 (`checkBillingActive`·`checkBillingAdmission` 항상 `{ ok: true }`, debit/settle 패스스루, 커밋 `475f619d`·`456e80b0`).

## 환경변수 (이름만 — 값 절대 기재 금지)

자세한 설명은 [docs/ENV.md](docs/ENV.md)를 보세요.

- `ACCESS_TOKEN` — 공개 주소 보호용 공유 토큰 (미설정 시 로컬 전용)
- `GEMINI_API_KEY` — Gemini 기본 무료 키 (또는 `GOOGLE_GENERATIVE_AI_API_KEY` / `GOOGLE_API_KEY`)
- `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `DEEPINFRA_API_KEY`, `COHERE_API_KEY` — 선택 LLM 키
- `LLM_GATEWAY_DEFAULT_MODEL` — 기본 모델 (기본값 `google/gemini-2.5-flash`)
- `KORTIX_BILLING_INTERNAL_ENABLED` — `false`로 설정 (과금 비활성화)
- `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `API_KEY_SECRET` — 기존 필수값 (상세는 `docs/ENV.md`)

## 로컬 실행 방법

```bash
# 1. 의존성 설치 (최초 1회)
pnpm install

# 2. 환경변수 설정 (.env.local 등에 — 값을 커밋하지 말 것)
#    ACCESS_TOKEN=<공유 토큰>
#    GEMINI_API_KEY=<Gemini 키>
#    KORTIX_BILLING_INTERNAL_ENABLED=false

# 3. 개발 서버 실행
pnpm dev
```

Docker Compose(로컬) 실행은 `scripts/compose/docker-compose.yml`을,
OpenShift 배포는 [docs/DEPLOY-OPENSHIFT.md](docs/DEPLOY-OPENSHIFT.md)를 보세요.

---

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/brandkit/Logo/Logomark/SVG/Logomark%20White.svg">
  <img src="apps/web/public/brandkit/Logo/Logomark/SVG/Logomark%20Black.svg" alt="Kortix" width="240" />
</picture>

# Kortix CompanyOS

**The open-source CompanyOS: the operating system for the AI-native company.**

Open Source &nbsp;·&nbsp; Extensible &nbsp;·&nbsp; Multiplayer &nbsp;·&nbsp; Sovereign

Connect every data source, orchestrate agents, and keep their skills, memory and connectors in one
git repo you own.

Build custom agents on pi and ship them from that repo. Schedules, webhooks, your tools' events
and your team's messages start them. My Kortix routes the work, and swarms of agents run it in
parallel, each on its own cloud computer with state that persists.

Agents connect to 3,000+ apps, build and host the apps your company needs, and land every change
through a review your team approves. Share agents and context across your whole team.
Open source, any model, on your infrastructure or ours.

[![GitHub stars](https://img.shields.io/github/stars/kortix-ai/CompanyOS?style=flat&color=111111&label=Stars)](https://github.com/kortix-ai/CompanyOS/stargazers)
[![Release](https://img.shields.io/github/v/release/kortix-ai/CompanyOS?style=flat&color=111111&label=Release)](https://github.com/kortix-ai/CompanyOS/releases/latest)
[![Guide](https://img.shields.io/badge/Guide-kortix.com%2Fdocs-111111.svg)](https://kortix.com/docs/guide)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-111111.svg)](#contributing)

[Website](https://kortix.com) · [Guide](https://kortix.com/docs/guide) · [Cloud](https://kortix.com/auth) · [AI Transformation](https://kortix.com/services) · [Manifesto](MANIFESTO.md)

<br />

<img src="apps/web/public/media/showcase/kortix-readme.gif" alt="The Kortix CompanyOS home page: the sovereign CompanyOS, and an agent building a revenue dashboard for a sample company in its own session" width="880" />

</div>

---

## A new kind of system

An agent today is one chat session on one machine. It waits for a person to type. It blocks while a
long job runs. Every task it takes on shares one context. It stops when the laptop sleeps. A person
can follow only a few such sessions at once, so human attention runs out long before the model does.

Kortix CompanyOS takes the session out of the person's hands. It is a **cloud-native agent harness**: you
write custom agents on pi, an open-source agent harness, and Kortix deploys them to the cloud and
supplies everything around the agent loop that one session cannot.

| | |
| --- | --- |
| **Always on** | Compute and state are separate. Every session runs on its own cloud computer. The computer sleeps 15 to 20 minutes after the last turn and wakes on the next message or event, with its full history. State lives in the repo, in Drive, in the session's `/workspace` and in the session's record. |
| **Event-driven** | Triggers start agents from schedules, signed webhooks, connector events, App events and merged change requests. A filter in code drops noise before any model runs. A session subscribes to the events of its own work, and an agent sets its own check-in before it stops. |
| **One agent to talk to** | You talk to **My Kortix**. It answers at once, hands writing, research, code and app work to the agent made for it in a session of its own, and tells you the result. Nothing it hands off blocks the conversation. A follow-up goes to the same agent, with everything that agent already knows. |
| **Swarms** | A session hands work off in the background, runs a workflow that coordinates many agents, and messages other sessions. Every child reports back by itself. Thousands of agents run in parallel on one config. |
| **Long horizon** | When a context fills, the agent continues in a fresh one and searches the session's full record for the exact lines it needs. Nothing is summarized. A job outlives one turn and one context window. |
| **Scales out** | Compute is disposable and state persists, so capacity grows by adding computers, not by growing one. Each new session gets its own computer. A sleeping computer uses no compute. |

```
  You, in the web app             Slack · Teams · email        Events
        │                         threads                      schedules · webhooks
        ▼                              │                       app + connector events
 ┌─────────────┐                       │                       change requests · loops
 │  My Kortix  │ answers at once,      │                              │
 │             │ never blocks          │                       ┌──────┴──────┐
 └──────┬──────┘                       │                       │  Triggers   │ filter in code,
        │ hands off in the background  │                       └──────┬──────┘ then start or wake
        ▼                              ▼                              ▼
 ┌────────────────────────────────────────────────────────────────────────┐
 │ Agent sessions: custom pi agents, each on its own cloud computer       │
 │ hand-offs · workflows · messages between sessions · reports back       │
 └────────────────────────────────────────────────────────────────────────┘
                                     │
                                     │ sleeps when idle, wakes with its full history
                                     ▼
   State that persists: git repo · Drive · /workspace · session record
   What lands on main goes through a change request a person approves
```

Connect your company's tools once, and every agent and every teammate works with them, with the
same skills and the same company memory. Your agents, skills, memory and connectors live in **one
git repo you own**: your whole company as code. Any model, your own keys, on Kortix Cloud, in your
VPC or on your own on-prem network.

---

## Kortix, end to end

One system, from the message that starts the work to the change that lands it.

| Layer | What it does | Guide |
| --- | --- | --- |
| **Reach** | People work from the web, desktop and mobile apps, the terminal, Slack, Microsoft Teams and email, and from other AI tools through MCP. All of them read the same projects and sessions. | [Everywhere](https://kortix.com/docs/guide#everywhere) |
| **Triggers** | Schedules, signed webhooks, connector events, App events and merged change requests start agents with nobody at the keyboard. A filter in code drops noise first. A loop wakes a session later, once or on repeat. | [Triggers](https://kortix.com/docs/guide#triggers) |
| **My Kortix** | The one agent you talk to. It hands each task to the agent made for it, runs the work in the background and reports the result. | [The built-in agent](https://kortix.com/docs/guide#the-built-in-agent) |
| **Agents** | Custom pi agents: a prompt, a model, permissions, and the skills, tools, commands and pi extensions they may use. An agent proposes changes to its own skills, and a person approves them. | [Agents](https://kortix.com/docs/guide#agents), [Skills](https://kortix.com/docs/guide#skills) |
| **Swarms** | Background hand-offs, workflows that run many agents at once, and messages between sessions. Thousands of agents run in parallel on one config. | [Several agents at once](https://kortix.com/docs/guide#several-agents-at-once) |
| **Outcomes** | A goal with a definition of done. An agent works it, wake after wake, until a separate verifier session confirms it is done. | [Outcomes](https://kortix.com/docs/guide#outcomes) |
| **Computers** | Every session gets its own isolated cloud computer: a terminal, a browser, a desktop you can watch live, the tools its sandbox template installs. It sleeps when idle and wakes with its full history. Connect your own computer for work that must run on it. | [Computers](https://kortix.com/docs/guide#computers) |
| **Memory and state** | The git repo holds the company's agents, skills and rules. Drive holds shared folders and company memory. `/workspace` keeps a session's files. When a context fills, the agent searches the session's full record word for word. | [Drive](https://kortix.com/docs/guide#drive) |
| **Connectors** | 3,000+ apps, plus MCP, OpenAPI, GraphQL and raw HTTP. Allow, Ask or Block per tool. Credentials stay on the server and never enter the machine. | [Connectors](https://kortix.com/docs/guide#connectors) |
| **Apps** | Agents build and host sites, internal tools and backends at a stable URL, behind Kortix sign-in. Always-on or on-demand machines, up to 20 per group, persistent volumes, snapshots, releases and rollback. | [Apps](https://kortix.com/docs/guide#apps) |
| **Models** | Kortix-managed models, your own provider keys, a ChatGPT subscription or a Claude subscription. Every request goes through the Kortix LLM gateway with budgets and access rules. | [Models](https://kortix.com/docs/guide#models) |
| **Team and control** | Roles, groups and per-resource permissions. Change requests a person approves, approval rules, an audit log, SAML 2.0 SSO and SCIM 2.0, secrets encrypted with a key per project. | [Teams](https://kortix.com/docs/guide#teams), [Security](https://kortix.com/docs/guide#security) |
| **Build on it** | The `kortix` CLI, the REST API, `@kortix/sdk`, its React hooks, `@kortix/ui` and generative UI. | [Developers](https://kortix.com/docs/developers) |
| **Run it anywhere** | Kortix Cloud, your VPC or your own on-prem network, from the same images. | [Self-host](https://kortix.com/docs/developers#self-hosting) |

---

## What is a CompanyOS?

An operating system is the layer everything on a computer runs on. A CompanyOS is that layer for
a company: the place its AI agents do the work, and the rules they work under.

| A computer's OS | Kortix CompanyOS |
| --- | --- |
| Shell | **My Kortix**: the one agent you talk to. It routes the work. |
| Programs | **Agents**: custom pi agents, each with a job, a model and a set of permissions |
| Libraries | **Skills**: written playbooks every agent shares |
| File system | **Drive**: shared folders, with company memory as Markdown files |
| Drivers | **Connectors**: 3,000+ apps, plus MCP, OpenAPI and raw HTTP |
| Processes | **Sessions**: each one on its own cloud computer that sleeps when idle |
| Interrupts and scheduler | **Triggers**: schedules, webhooks and app events, 24/7 |
| Users and permissions | **Roles, groups and approvals**: a person approves what reaches `main` |

`kortix.yaml` declares all of it, and every agent, skill and rule is a file in one repo you own.
That is your company as code.

---

## Three things make it yours

| | |
| --- | --- |
| **Multiplayer AI**<br />One AI for the whole team. | Everyone works with the same agents, skills, memory and connectors, from the web app, Slack or Microsoft Teams. Roles, groups and per-resource permissions decide who may do what, and a person approves what reaches `main`. |
| **Company as code**<br />Extensible to the core. | Every agent, skill, rule, connector and piece of context is a file in one git repo: versioned, reviewed and extended like software. The agents and the harness they run on are open source. 3,000+ apps, plus MCP, OpenAPI and raw HTTP. A CLI and a TypeScript SDK. |
| **Sovereign and open**<br />Own your data and your infrastructure. | Open source: read it, fork it, audit it. Self-host in your VPC or on-prem. Any model provider with your own keys. Secrets encrypted at rest with a key per project. |

---

## Give it an outcome. AI agents run it 24/7.

```
Outcome ──> Plan ──> Work ──> Verify ──> Learn ──┐
   ^                                             │
   └──────────── the next run starts there ──────┘
```

1. **Outcome.** You state it once, in plain words, with the rules that matter.
2. **Plan.** An agent owns it end to end, breaks it into work and wakes itself on a schedule.
3. **Work.** Agents run on their own cloud computers at any hour, started by schedules, webhooks and your tools.
4. **Verify.** A separate agent checks the result, and changes land through a change request you approve.
5. **Learn.** What the agents learned goes back into company memory and skills. Every run makes the next one better.

Thousands of agents can run in parallel on one config. [How outcomes work →](https://kortix.com/docs/guide#outcomes)

---

## Quickstart

Three commands. Build your company like a codebase, then bring it live.

```bash
# 1 · Install the CLI
curl -fsSL https://kortix.com/install | bash

# 2 · Scaffold a project: kortix.yaml plus your agents, skills and runtime config
kortix init

# 3 · Ship it: push the repo and bring the whole thing live in the cloud
kortix ship
```

From here:

```bash
kortix sessions new --prompt "Summarize this week's commits and open a change request"
kortix cr ls          # review what an agent proposes, merge to keep it
kortix chat           # talk to a session's agent from your terminal
```

No setup: sign up at **[kortix.com](https://kortix.com)**, create a project and start a session.
The **[Guide](https://kortix.com/docs/guide)** walks you through Kortix CompanyOS from A to Z.

---

## What runs on Kortix CompanyOS

- **SciencePal**, the AI research assistant of the Hong Kong Institute of AI for Science at City University of Hong Kong, built from Kortix's open-source code.
- **[Platinum](https://www.platinum.dev)**, a microVM sandbox cloud for AI agents, built and tested by agents on Kortix.
- **Kortix itself**: an intake agent triages every issue and worker agents fix it on their own machines.
- **An AI-run hedge fund desk**, our own, on real public SEC data with simulated capital.
- **A US telecommunications infrastructure company** whose agents design fiber routes, self-hosted in its own cloud.
- **An international executive search firm**, rebuilt around agents.
- **WRITER**, the enterprise AI platform, built from Kortix's open-source code.
- **Wring**, autonomous AWS cost optimization.

[See the case studies →](https://kortix.com/#case-studies)

---

## Self-host

Kortix CompanyOS is self-hosting native: one Docker Compose stack in your cloud account, your VPC or on your
own servers, from the same images the managed cloud runs.

```bash
curl -fsSL https://kortix.com/install | bash
kortix self-host start
kortix hosts use selfhost  # ↔  kortix hosts use cloud
```

The first run asks six things and no model key. You connect GitHub and add model keys in the app
afterwards. Agent sandboxes run on the provider you configure (Platinum by default), and the stack
pulls its images from Docker Hub, so this is a self-hosted install, not a disconnected one.
[Self-hosting guide →](https://kortix.com/docs/host)

---

## Security

One isolated machine per session · per-resource permissions for people and agents · roles, groups
and an audit trail · SAML 2.0 single sign-on and SCIM 2.0 · connector credentials held server-side
· secrets encrypted at rest with a key per project · merge deny-by-default for agents · approval
rules you set · Kortix Cloud, your VPC or on-prem. **SOC 2 Type I verified.**
[Security →](https://kortix.com/security)

---

## AI Transformation, done for you

Don't want to build it yourself? Our team maps your company, unifies your data, automates the work
with agents, builds your custom apps and trains your team, all on Kortix CompanyOS, in a repo you own.
**[kortix.com/services](https://kortix.com/services)**

---

## White-label

Kortix stays open source. A free white-label license lets you run it under your own name and logo,
in your own structure, and as a hosted service for your customers. It requires
[Platinum](https://www.platinum.dev) as your exclusive compute provider for everything it offers.
Sign online and you are licensed on the spot. The agreement sets every term:
**[WHITE-LABEL-LICENSE.md](WHITE-LABEL-LICENSE.md)**. Custom terms:
[marko@kortix.ai](mailto:marko@kortix.ai).

---

## Contributing

```bash
pnpm install
pnpm dev            # web + API (scripts/dev-local.sh)
pnpm dev:web        # web app only
pnpm dev:api        # API only
pnpm dev:sandbox    # build the local sandbox image
pnpm build          # build all packages
pnpm nuke           # tear down the local Docker environment
```

Apps live under `apps/` (`web`, `api`, `cli`, `desktop-electron`, `mobile`, `sandbox`). The Guide
and the developer reference are in `apps/web/content/docs`. The whole platform ships under one
version (root `VERSION`): API, frontend, CLI and desktop release together as `vX.Y.Z`.

Local secrets, test lanes and the PR loop: **[CONTRIBUTING.md](CONTRIBUTING.md)**. Issues and pull
requests are welcome.

---

<div align="center">
<br />
<strong>We are building the Operating System for SuperIntelligence: for companies run by AI, owned end to end.</strong>
<br /><br />
<a href="https://kortix.com">kortix.com</a>
</div>
