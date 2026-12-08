# OpenShift rootless manifests (draft)

Deployment + Service + Route for the three platform services, all on port
8080, all runnable as an arbitrary UID under the restricted SCC.

| File | Service | Port | readOnlyRootFilesystem |
| --- | --- | --- | --- |
| `api.yaml` | kortix-api | 8080 | true (emptyDir `/tmp`, `.kortix-data`) |
| `web.yaml` | kortix-web | 8080 | **false** — entrypoint rewrites the bundle with `sed -i` and Next.js writes its cache under `.next` |
| `llm-gateway.yaml` | kortix-llm-gateway | 8080 | true (emptyDir `/tmp`); no Route — internal only |

## Rules

- `runAsNonRoot: true`, `runAsUser` never set: the SCC injects the UID.
  Images must not assume uid 1000/1001. Writable paths are made
  group-root-writable in the Dockerfiles (`chgrp 0` + `chmod g=u`) so the
  arbitrary UID (a member of gid 0) can write them.
- No secret values in these files. Create `kortix-api-secrets` /
  `kortix-gateway-secrets` Secrets and wire them in before applying.
- Namespace `kortix` is a placeholder. Apply with
  `kubectl apply -n <namespace> -f infra/openshift/` after replacing the
  `kortix/*:latest` image refs with the built image refs.
- These are drafts. They were never applied to any cluster, and the live
  manifests under `~/workspace/companyos-openshift` were not touched.

## What is NOT here (deliberate)

- **Sandbox image** (`apps/sandbox/Dockerfile`): not an OpenShift service.
  Its daemon port 8000 is the in-sandbox port the API proxy addresses
  (`DAEMON_PORT = 8000` in `apps/api/src`), so it stays 8000.
- **voxl** (`apps/sandbox/voxl/Dockerfile`): a binary baked into the
  sandbox image; final stage is `scratch` with no user. Not deployed.
- **Caddy** (`apps/cli/src/self-host/caddy/Dockerfile`): self-host only,
  binds 80/443 for TLS. On OpenShift the Route terminates TLS.
- **Supabase stack** (auth, rest, realtime, storage, meta, studio, db,
  Kong, MinIO): worker 4 owns that cleanup. `auth`
  (`supabase/gotrue:v2.189.0`, service `supabase-auth` in
  `apps/cli/src/self-host/assets/supabase/docker-compose.yml`) is the
  removal candidate for a personal install — reported here only, not
  removed.
- **Self-host compose** (`apps/cli/src/self-host/assets/kortix-compose.yml`):
  not changed. It is the Docker/VPS target, not OpenShift: `kortix-api`
  and `kortix-migrate` run as `user: "0:0"` and Caddy publishes 80/443.
  Its tests pin those values (`compose-assets.test.ts`: gateway 8090,
  frontend 3000).

## Verification status

- `docker build` NOT run: VM RAM exhausted (7.7 GB / 7.8 GB used at task
  time). Run after freeing memory, from the repo root:
  - `docker build --build-arg SERVICE=apps/api -f apps/api/Dockerfile -t kortix/kortix-api:rootless .`
  - `docker build -f apps/llm-gateway/Dockerfile -t kortix/kortix-gateway:rootless .`
  - Web needs a host build first: `cd apps/web && NEXT_OUTPUT=standalone pnpm run build`, then `docker build -f apps/web/Dockerfile -t kortix/kortix-frontend:rootless .` from the repo root.
  - Then run each image with an arbitrary UID to prove rootless works:
    `docker run --rm -u 12345:0 -p 8080:8080 <image>` and check the
    health endpoint (`/health/ready` api, `/` web, `/health` gateway).
- `kubectl apply --dry-run=client -f infra/openshift/` NOT run (no
  cluster access from this VM). Run it before any real apply.
