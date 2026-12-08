import { ACCOUNT_ACTIONS, assertAuthorized } from '../../iam';
import { actorOf } from '../../iam/actor';
import { auth, errors, json } from '../../openapi';
import { readJsonObject } from '../../shared/http-body';
import {
  commitFiles,
  createBranchRef,
  createInstallationToken,
  createPullRequest,
  getBranchCommitSha,
  getRepo,
  listInstallationRepositories,
  listRepositoryBranches,
} from '../github';
import { GitHubApiError } from '../github-http';
import { resolveProjectAccount } from '../lib/access';
import { projectsApp } from '../lib/app';
import {
  createGitHubInstallationInstallUrl,
  getAccountGitHubInstallation,
} from '../lib/git';
import {
  githubInstallationUnreachableBody,
  isGitHubInstallationUnreachable,
} from '../lib/github-installation-errors';
import { normalizeString, serializeGitHubRepo } from '../lib/serializers';
import { createRoute, z } from '@hono/zod-openapi';
import { rethrowDatabaseError } from '../../shared/database-errors';

const RepositoryBranchesResponseSchema = z.object({
  account_id: z.string(),
  installation_id: z.string(),
  owner_login: z.string(),
  repo_full_name: z.string(),
  default_branch: z.string(),
  branches: z.array(z.object({
    name: z.string(),
    protected: z.boolean(),
  })),
}).openapi('RepositoryBranchesResponse');

const CreateBranchResponseSchema = z.object({
  account_id: z.string(),
  installation_id: z.string(),
  owner_login: z.string(),
  repo_full_name: z.string(),
  branch: z.string(),
  from_branch: z.string(),
  sha: z.string(),
}).openapi('CreateBranchResponse');

const CommitFilesResponseSchema = z.object({
  account_id: z.string(),
  installation_id: z.string(),
  owner_login: z.string(),
  repo_full_name: z.string(),
  branch: z.string(),
  files_committed: z.number(),
  message: z.string(),
}).openapi('CommitFilesResponse');

const CreatePullRequestResponseSchema = z.object({
  account_id: z.string(),
  installation_id: z.string(),
  owner_login: z.string(),
  repo_full_name: z.string(),
  number: z.number(),
  html_url: z.string(),
  title: z.string(),
  head: z.string(),
  base: z.string(),
  state: z.string(),
}).openapi('CreatePullRequestResponse');

type GitHubWriteTarget =
  | {
      installation: NonNullable<
        Awaited<ReturnType<typeof getAccountGitHubInstallation>>
      >;
      owner: string;
      repo: string;
    }
  | { error: string; status: 400 | 409; install_url?: string };

/**
 * Shared guard for the GitHub write routes: the repo must belong to the
 * account's installation. Returns the installation and the split repo name,
 * or the error payload the route answers with.
 */
async function resolveGitHubWriteTarget(
  scope: { accountId: string; userId: string },
  installationId: string,
  repoFullName: string,
): Promise<GitHubWriteTarget> {
  const [owner, repo, extra] = repoFullName.split('/');
  if (!owner || !repo || extra) {
    return { error: 'repo_full_name must use the owner/repository format', status: 400 };
  }
  const installation = await getAccountGitHubInstallation(scope.accountId, installationId);
  if (!installation) {
    return {
      error: 'Selected GitHub installation is not connected to this account',
      status: 409,
      install_url:
        (await createGitHubInstallationInstallUrl(scope.accountId, scope.userId)) ?? undefined,
    };
  }
  if (owner.toLowerCase() !== installation.ownerLogin.toLowerCase()) {
    return {
      error: `GitHub installation ${installationId} belongs to ${installation.ownerLogin}`,
      status: 400,
    };
  }
  return { installation, owner, repo };
}

/** A GitHub 422 (ref exists, empty diff, PR already open) is a caller conflict, not a 502. */
function githubWriteConflictStatus(error: unknown): 409 | null {
  if (error instanceof GitHubApiError && error.status === 422) return 409;
  return null;
}

/** Git ref rules, subset: no `..`, no `//`, no leading/trailing `/`, no `.lock` suffix. */
function isValidBranchName(branch: string): boolean {
  return (
    branch.length > 0 &&
    branch.length <= 255 &&
    !branch.startsWith('/') &&
    !branch.endsWith('/') &&
    !branch.includes('..') &&
    !branch.includes('//') &&
    !branch.endsWith('.lock') &&
    /^[A-Za-z0-9._\-/]+$/.test(branch)
  );
}

function isValidFilePath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 1024 &&
    !path.startsWith('/') &&
    !path.includes('..') &&
    !path.includes('\0')
  );
}

export function registerGithubRepositoriesRoutes(): void {
  // GET /v1/projects/github/repositories?account_id=...
  //
  // Repositories an ACCOUNT connection can see. The instance backend ("Kortix
  // managed") is a different concept and lives under its own namespace,
  // GET /v1/projects/git/backend/repositories — it never appears here, because
  // on cloud its owner holds every customer's project repository.

  projectsApp.openapi(
    createRoute({
      method: 'get',
      path: '/github/repositories',
      operationId: 'workspaces.github.repositories.list',
      'x-kortix-action': ACCOUNT_ACTIONS.PROJECT_CREATE,
      'x-kortix-exposure': 'agent',
      tags: ['github'],
      summary: 'List repositories available to a GitHub App installation',
      ...auth,
      request: {
        query: z.object({}).passthrough(),
      },
      responses: {
        200: json(z.any(), 'Repositories available to the installation'),
        ...errors(403, 409, 502),
      },
    }),
    async (c) => {
      const scope = await resolveProjectAccount(c);
      await assertAuthorized(await actorOf(c, scope.accountId), ACCOUNT_ACTIONS.PROJECT_CREATE);

      const installationId = normalizeString(
        c.req.query('installation_id') ?? c.req.query('installationId'),
      );
      const search = normalizeString(c.req.query('search'))?.slice(0, 120) ?? undefined;
      const requestedLimit = Number.parseInt(c.req.query('limit') ?? '', 10);
      const limit = Number.isFinite(requestedLimit)
        ? Math.min(100, Math.max(1, requestedLimit))
        : 100;

      // A read-only browse: with no id it shows the oldest connection's repos.
      // The write paths (create-repo, link-repository) use
      // `requireAccountGitHubInstallation` instead and refuse to guess.
      const installation = await getAccountGitHubInstallation(scope.accountId, installationId);
      if (!installation) {
        return c.json({
          error: installationId
            ? 'Selected GitHub installation is not connected to this account'
            : 'Install the Kortix GitHub App before importing repositories',
          install_url: await createGitHubInstallationInstallUrl(scope.accountId, scope.userId),
        }, 409);
      }

      try {
        const repos = await listInstallationRepositories(installation.installationId, {
          owner: installation.ownerLogin,
          ownerType: installation.ownerType === 'User' ? 'User' : 'Organization',
          search,
          limit,
        });
        return c.json({
          account_id: scope.accountId,
          installation_id: installation.installationId,
          owner_login: installation.ownerLogin,
          repositories: repos.map(serializeGitHubRepo),
        });
      } catch (error) {
        if (isGitHubInstallationUnreachable(error)) {
          return c.json(
            githubInstallationUnreachableBody(
              installation.installationId,
              await createGitHubInstallationInstallUrl(scope.accountId, scope.userId),
            ),
            409,
          );
        }
        rethrowDatabaseError(error);
        return c.json({
          error: (error as Error).message || 'Failed to list GitHub repositories',
        }, 502);
      }
    },
  );

  // GET /v1/projects/github/repository-branches?account_id=...&installation_id=...&repo_full_name=...

  projectsApp.openapi(
    createRoute({
      method: 'get',
      path: '/github/repository-branches',
      operationId: 'workspaces.github.repository_branches.list',
      'x-kortix-action': ACCOUNT_ACTIONS.PROJECT_CREATE,
      'x-kortix-exposure': 'agent',
      tags: ['github'],
      summary: 'List existing branches for a GitHub repository',
      ...auth,
      request: {
        query: z.object({
          account_id: z.string().min(1),
          installation_id: z.string().regex(/^\d+$/),
          repo_full_name: z.string().min(3),
        }),
      },
      responses: {
        200: json(RepositoryBranchesResponseSchema, 'Repository branches'),
        ...errors(400, 409, 502),
      },
    }),
    async (c) => {
      const scope = await resolveProjectAccount(c);
      await assertAuthorized(await actorOf(c, scope.accountId), ACCOUNT_ACTIONS.PROJECT_CREATE);

      const installationId = c.req.valid('query').installation_id;
      const repoFullName = c.req.valid('query').repo_full_name;
      const [owner, repoName, extra] = repoFullName.split('/');
      if (!owner || !repoName || extra) {
        return c.json({ error: 'repo_full_name must use the owner/repository format' }, 400);
      }

      const installation = await getAccountGitHubInstallation(scope.accountId, installationId);
      if (!installation) {
        return c.json({
          error: 'Selected GitHub installation is not connected to this account',
          install_url: await createGitHubInstallationInstallUrl(scope.accountId, scope.userId),
        }, 409);
      }
      if (owner.toLowerCase() !== installation.ownerLogin.toLowerCase()) {
        return c.json({
          error: `GitHub installation ${installationId} belongs to ${installation.ownerLogin}`,
        }, 400);
      }

      try {
        const token = await createInstallationToken(installation.installationId);
        const authContext = { token: token.token };
        const [repo, branches] = await Promise.all([
          getRepo({ owner, repo: repoName, auth: authContext }),
          listRepositoryBranches({ owner, repo: repoName, auth: authContext }),
        ]);
        return c.json({
          account_id: scope.accountId,
          installation_id: installation.installationId,
          owner_login: installation.ownerLogin,
          repo_full_name: repo.full_name,
          default_branch: repo.default_branch,
          branches,
        }, 200);
      } catch (error) {
        if (isGitHubInstallationUnreachable(error)) {
          return c.json(
            githubInstallationUnreachableBody(
              installation.installationId,
              await createGitHubInstallationInstallUrl(scope.accountId, scope.userId),
            ),
            409,
          );
        }
        rethrowDatabaseError(error);
        return c.json({
          error: (error as Error).message || 'Failed to list GitHub repository branches',
        }, 502);
      }
    },
  );

  // POST /v1/projects/github/repository-branches — create a branch.
  //
  // Body: account_id, installation_id, repo_full_name, branch (new name),
  // from_branch (default: the repo default branch) or sha (explicit base).
  // The repository panel calls this before committing files to a new branch.

  projectsApp.openapi(
    createRoute({
      method: 'post',
      path: '/github/repository-branches',
      operationId: 'workspaces.github.repository_branches.create',
      'x-kortix-action': ACCOUNT_ACTIONS.PROJECT_CREATE,
      'x-kortix-exposure': 'agent',
      tags: ['github'],
      summary: 'Create a branch in a GitHub repository',
      ...auth,
      request: {
        body: { content: { 'application/json': { schema: z.object({}).passthrough() } } },
      },
      responses: {
        201: json(CreateBranchResponseSchema, 'Created branch'),
        ...errors(400, 403, 409, 502),
      },
    }),
    async (c) => {
      const body = await readJsonObject(c);
      const scope = await resolveProjectAccount(c, body);
      await assertAuthorized(await actorOf(c, scope.accountId), ACCOUNT_ACTIONS.PROJECT_CREATE);

      const installationId = normalizeString(body.installation_id ?? body.installationId);
      if (!installationId || !/^\d+$/.test(installationId)) {
        return c.json({ error: 'installation_id must be a GitHub installation id' }, 400);
      }
      const repoFullName = normalizeString(body.repo_full_name ?? body.repoFullName);
      if (!repoFullName) {
        return c.json({ error: 'repo_full_name is required' }, 400);
      }
      const branch = normalizeString(body.branch);
      if (!branch || !isValidBranchName(branch)) {
        return c.json({ error: 'branch must be a valid Git branch name' }, 400);
      }
      const fromBranch = normalizeString(body.from_branch ?? body.fromBranch);
      const sha = normalizeString(body.sha);
      if (sha && !/^[0-9a-f]{40}$/i.test(sha)) {
        return c.json({ error: 'sha must be a 40-character commit SHA' }, 400);
      }

      const target = await resolveGitHubWriteTarget(scope, installationId, repoFullName);
      if ('error' in target) {
        return c.json(
          { error: target.error, ...(target.install_url ? { install_url: target.install_url } : {}) },
          target.status,
        );
      }

      try {
        const token = await createInstallationToken(target.installation.installationId);
        const authContext = { token: token.token };
        const baseBranch = fromBranch ?? (await getRepo({
          owner: target.owner,
          repo: target.repo,
          auth: authContext,
        })).default_branch;
        const baseSha = sha ?? await getBranchCommitSha({
          owner: target.owner,
          repo: target.repo,
          branch: baseBranch,
          auth: authContext,
        });
        await createBranchRef({
          owner: target.owner,
          repo: target.repo,
          branch,
          sha: baseSha,
          auth: authContext,
        });
        return c.json({
          account_id: scope.accountId,
          installation_id: target.installation.installationId,
          owner_login: target.installation.ownerLogin,
          repo_full_name: `${target.owner}/${target.repo}`,
          branch,
          from_branch: baseBranch,
          sha: baseSha,
        }, 201);
      } catch (error) {
        if (isGitHubInstallationUnreachable(error)) {
          return c.json(
            githubInstallationUnreachableBody(
              target.installation.installationId,
              await createGitHubInstallationInstallUrl(scope.accountId, scope.userId),
            ),
            409,
          );
        }
        rethrowDatabaseError(error);
        const conflict = githubWriteConflictStatus(error);
        if (conflict) {
          return c.json({ error: (error as Error).message }, conflict);
        }
        return c.json({
          error: (error as Error).message || 'Failed to create GitHub branch',
        }, 502);
      }
    },
  );

  // POST /v1/projects/github/repository-commits — commit files as one commit.
  //
  // Body: account_id, installation_id, repo_full_name, branch, message,
  // files [{ path, content }], author_name?, author_email?. One commit for
  // the whole file set, through the Git Data API (`commitFiles`).

  projectsApp.openapi(
    createRoute({
      method: 'post',
      path: '/github/repository-commits',
      operationId: 'workspaces.github.repository_commits.create',
      'x-kortix-action': ACCOUNT_ACTIONS.PROJECT_CREATE,
      'x-kortix-exposure': 'agent',
      tags: ['github'],
      summary: 'Commit files to a branch in a GitHub repository',
      ...auth,
      request: {
        body: { content: { 'application/json': { schema: z.object({}).passthrough() } } },
      },
      responses: {
        201: json(CommitFilesResponseSchema, 'Committed files'),
        ...errors(400, 403, 409, 502),
      },
    }),
    async (c) => {
      const body = await readJsonObject(c);
      const scope = await resolveProjectAccount(c, body);
      await assertAuthorized(await actorOf(c, scope.accountId), ACCOUNT_ACTIONS.PROJECT_CREATE);

      const installationId = normalizeString(body.installation_id ?? body.installationId);
      if (!installationId || !/^\d+$/.test(installationId)) {
        return c.json({ error: 'installation_id must be a GitHub installation id' }, 400);
      }
      const repoFullName = normalizeString(body.repo_full_name ?? body.repoFullName);
      if (!repoFullName) {
        return c.json({ error: 'repo_full_name is required' }, 400);
      }
      const branch = normalizeString(body.branch);
      if (!branch || !isValidBranchName(branch)) {
        return c.json({ error: 'branch must be a valid Git branch name' }, 400);
      }
      const message = normalizeString(body.message);
      if (!message) {
        return c.json({ error: 'message is required' }, 400);
      }
      const rawFiles = body.files;
      if (!Array.isArray(rawFiles) || rawFiles.length === 0 || rawFiles.length > 500) {
        return c.json({ error: 'files must be a non-empty array of at most 500 files' }, 400);
      }
      const files: Array<{ path: string; content: string }> = [];
      for (const raw of rawFiles) {
        const file = raw as { path?: unknown; content?: unknown };
        const path = typeof file.path === 'string' ? file.path : '';
        const content = typeof file.content === 'string' ? file.content : null;
        if (!isValidFilePath(path) || content === null) {
          return c.json({ error: 'each file needs a valid path and string content' }, 400);
        }
        files.push({ path, content });
      }

      const target = await resolveGitHubWriteTarget(scope, installationId, repoFullName);
      if ('error' in target) {
        return c.json(
          { error: target.error, ...(target.install_url ? { install_url: target.install_url } : {}) },
          target.status,
        );
      }

      try {
        const token = await createInstallationToken(target.installation.installationId);
        await commitFiles({
          owner: target.owner,
          repo: target.repo,
          branch,
          files,
          message,
          authorName: normalizeString(body.author_name ?? body.authorName) ?? undefined,
          authorEmail: normalizeString(body.author_email ?? body.authorEmail) ?? undefined,
          auth: { token: token.token, source: 'app_installation' },
        });
        return c.json({
          account_id: scope.accountId,
          installation_id: target.installation.installationId,
          owner_login: target.installation.ownerLogin,
          repo_full_name: `${target.owner}/${target.repo}`,
          branch,
          files_committed: files.length,
          message,
        }, 201);
      } catch (error) {
        if (isGitHubInstallationUnreachable(error)) {
          return c.json(
            githubInstallationUnreachableBody(
              target.installation.installationId,
              await createGitHubInstallationInstallUrl(scope.accountId, scope.userId),
            ),
            409,
          );
        }
        rethrowDatabaseError(error);
        const conflict = githubWriteConflictStatus(error);
        if (conflict) {
          return c.json({ error: (error as Error).message }, conflict);
        }
        return c.json({
          error: (error as Error).message || 'Failed to commit files to GitHub',
        }, 502);
      }
    },
  );

  // POST /v1/projects/github/pull-requests — open a pull request.
  //
  // Body: account_id, installation_id, repo_full_name, title, head, base,
  // body?, draft?. Uses the installation token; the App manifest already
  // requests `pull_requests: write` for this call.

  projectsApp.openapi(
    createRoute({
      method: 'post',
      path: '/github/pull-requests',
      operationId: 'workspaces.github.pull_requests.create',
      'x-kortix-action': ACCOUNT_ACTIONS.PROJECT_CREATE,
      'x-kortix-exposure': 'agent',
      tags: ['github'],
      summary: 'Open a pull request in a GitHub repository',
      ...auth,
      request: {
        body: { content: { 'application/json': { schema: z.object({}).passthrough() } } },
      },
      responses: {
        201: json(CreatePullRequestResponseSchema, 'Created pull request'),
        ...errors(400, 403, 409, 502),
      },
    }),
    async (c) => {
      const body = await readJsonObject(c);
      const scope = await resolveProjectAccount(c, body);
      await assertAuthorized(await actorOf(c, scope.accountId), ACCOUNT_ACTIONS.PROJECT_CREATE);

      const installationId = normalizeString(body.installation_id ?? body.installationId);
      if (!installationId || !/^\d+$/.test(installationId)) {
        return c.json({ error: 'installation_id must be a GitHub installation id' }, 400);
      }
      const repoFullName = normalizeString(body.repo_full_name ?? body.repoFullName);
      if (!repoFullName) {
        return c.json({ error: 'repo_full_name is required' }, 400);
      }
      const title = normalizeString(body.title);
      if (!title) {
        return c.json({ error: 'title is required' }, 400);
      }
      const head = normalizeString(body.head);
      if (!head || !isValidBranchName(head)) {
        return c.json({ error: 'head must be a valid Git branch name' }, 400);
      }
      const base = normalizeString(body.base);
      if (!base || !isValidBranchName(base)) {
        return c.json({ error: 'base must be a valid Git branch name' }, 400);
      }
      const prBody = normalizeString(body.body) ?? undefined;
      const draft = body.draft === true;

      const target = await resolveGitHubWriteTarget(scope, installationId, repoFullName);
      if ('error' in target) {
        return c.json(
          { error: target.error, ...(target.install_url ? { install_url: target.install_url } : {}) },
          target.status,
        );
      }

      try {
        const token = await createInstallationToken(target.installation.installationId);
        const pr = await createPullRequest({
          owner: target.owner,
          repo: target.repo,
          title,
          head,
          base,
          body: prBody,
          draft,
          auth: { token: token.token, source: 'app_installation' },
        });
        return c.json({
          account_id: scope.accountId,
          installation_id: target.installation.installationId,
          owner_login: target.installation.ownerLogin,
          repo_full_name: `${target.owner}/${target.repo}`,
          number: pr.number,
          html_url: pr.html_url,
          title: pr.title,
          head: pr.head.ref,
          base: pr.base.ref,
          state: pr.state,
        }, 201);
      } catch (error) {
        if (isGitHubInstallationUnreachable(error)) {
          return c.json(
            githubInstallationUnreachableBody(
              target.installation.installationId,
              await createGitHubInstallationInstallUrl(scope.accountId, scope.userId),
            ),
            409,
          );
        }
        rethrowDatabaseError(error);
        const conflict = githubWriteConflictStatus(error);
        if (conflict) {
          return c.json({ error: (error as Error).message }, conflict);
        }
        return c.json({
          error: (error as Error).message || 'Failed to create GitHub pull request',
        }, 502);
      }
    },
  );
}
