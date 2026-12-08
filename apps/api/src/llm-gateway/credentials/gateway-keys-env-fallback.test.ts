import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { GatewayResolutionError } from '@kortix/llm-gateway';

// Operator env fallback for LLM provider keys (self-host free BYOK keys):
// the named DB store serves first, then the legacy project secrets, then
// the operator env value read through `config` (gateway-keys.ts). With no
// key anywhere, resolution refuses with `provider_not_connected`. The
// platform default model is `google/gemini-2.5-flash` (config.ts).
//
// Only fake values appear here ('test-token', 'test-db-value',
// 'test-legacy-value', 'sec-test').

const config: Record<string, unknown> = {};
mock.module('../../config', () => ({ config }));

// The DB stores, stubbed empty unless a test pins a row.
let sharedSecrets: {
  secrets: Array<{ secretId: string; label: string; value: string | null }>;
  coolingDown: boolean;
  withheld: number;
} = { secrets: [], coolingDown: false, withheld: 0 };
let legacySecrets: Array<{ identifier: string; secretId: string; value: string }> = [];

const resolveProjectSharedProviderSecrets = mock(async (_input: unknown) => sharedSecrets);
const resolveProjectSecretsForConsumer = mock(async (_input: unknown) => legacySecrets);
mock.module('../../secrets/account-resource', () => ({
  resolveProjectSharedProviderSecrets,
  resolveSessionProviderSecrets: async () => ({ configured: false, coolingDown: false, secrets: [] }),
  resolveDefaultCodexAccountSecret: async () => null,
  listUsableGatewaySecrets: async () => [],
  listGrantedGatewaySecretNames: async () => [],
  encryptAccountSecret: (_accountId: string, value: string) => value,
  decryptAccountSecret: (_accountId: string, value: string) => value,
}));
mock.module('../../projects/secrets', () => ({
  resolveProjectSecretsForConsumer,
  listProjectSecretNamesForConsumer: async () => [],
  getProjectSecretValueForConsumer: async () => null,
}));

mock.module('../../repositories/project-model-access', () => ({
  getProjectGatewayResolution: async () => ({
    access: { disabledProviders: [], disabledModels: [] },
    restrictedModels: [],
    customProviders: [],
  }),
  getProjectModelAccess: async () => ({ disabledProviders: [], disabledModels: [] }),
}));

mock.module('../../billing/services/entitlements', () => ({
  accountMayUseManagedModels: async () => true,
  getCachedAccountTier: async () => 'none',
  getAccountTier: async () => 'none',
}));

mock.module('../../accounts/data-boundary-core', () => ({
  accountDataBoundary: async () => null,
}));

mock.module('../models/provider-registry', () => ({
  resolveCatalogUpstream: () => ({
    kind: 'openai-compat',
    envVar: 'GOOGLE_GENERATIVE_AI_API_KEY',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
  }),
}));

// The managed lineup stays empty here: the tests below prove the BYOK/env
// path, never a managed model. `resolvePlatformDefaultModelId` stays real.
const realManagedModels = await import('../models/managed-models');
mock.module('../models/managed-models', () => ({
  ...realManagedModels,
  managedLineup: () => [],
  getRuntimeManagedModel: () => undefined,
  isManagedAudioModelId: () => false,
  isKnownManagedModelId: () => false,
  isRetiredManagedModelId: () => false,
}));

mock.module('../credentials/codex', () => ({
  CHATGPT_CODEX_BASE_URL: 'https://codex.test',
  CODEX_USER_AGENT: 'codex-test',
  resolveCodexCredential: async () => null,
  resolveCodexAccountCredential: async () => null,
  CodexRefreshError: class CodexRefreshError extends Error {},
}));

mock.module('../credentials/opencode-console', () => ({
  opencodeInferenceBaseUrl: () => null,
  parseOpencodeLogin: () => null,
  resolveOpencodeLogin: async () => null,
}));

mock.module('../models/catalog-models', () => ({
  capabilitiesForModel: () => ({ reasoning: false, temperature: true }),
  gatewayModelCatalog: () => ({}),
}));

mock.module('../models/codex-models', () => ({
  isRefusedCodexModelId: () => false,
}));

mock.module('../custom-providers', () => ({
  customProviderDescriptor: () => {
    throw new Error('custom providers unused here');
  },
  customProviderSecretName: (id: string) => `custom-provider-key:${id}`,
}));

mock.module('../../claude-subscription/accounts', () => ({
  resolveClaudeCredentials: async () => null,
}));

// Real descriptors; only the pricing lookup is stubbed (no price for a
// BYOK key, and no pricing read in this file).
const realDescriptors = await import('../resolution/descriptors');
mock.module('../resolution/descriptors', () => ({
  ...realDescriptors,
  livePricing: () => undefined,
}));

const { resolveGatewayKeyValues, connectedGatewayKeyNames } = await import('./gateway-keys');
const { resolveCandidates } = await import('../resolution/resolve-candidates');
const { resolvePlatformDefaultModelId } = await import('../models/managed-models');

const scope = {
  accountId: 'acct-test',
  projectId: 'proj-test',
  userId: 'user-test',
  grantUserId: null,
};

function principal(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'user-test',
    accountId: 'acct-test',
    projectId: 'proj-test',
    dataBoundary: null,
    ...overrides,
  };
}

beforeEach(() => {
  for (const key of Object.keys(config)) delete config[key];
  sharedSecrets = { secrets: [], coolingDown: false, withheld: 0 };
  legacySecrets = [];
  resolveProjectSharedProviderSecrets.mockClear();
  resolveProjectSecretsForConsumer.mockClear();
});

describe('operator env fallback reads through config', () => {
  test('serves the env key when neither DB store has a value', async () => {
    config.GOOGLE_GENERATIVE_AI_API_KEY = 'test-token';
    const result = await resolveGatewayKeyValues({
      ...scope,
      providerId: 'google',
      name: 'GOOGLE_GENERATIVE_AI_API_KEY',
    });
    expect(result.store).toBe('env');
    expect(result.keys).toHaveLength(1);
    expect(result.keys[0]?.value).toBe('test-token');
    // The identifier names the key, never its value.
    expect(result.keys[0]?.identifier).toBe('operator-env:GOOGLE_GENERATIVE_AI_API_KEY');
  });

  test('serves a Google alias (GEMINI_API_KEY) for the canonical name', async () => {
    config.GEMINI_API_KEY = 'test-token';
    const result = await resolveGatewayKeyValues({
      ...scope,
      providerId: 'google',
      name: 'GOOGLE_GENERATIVE_AI_API_KEY',
    });
    expect(result.store).toBe('env');
    expect(result.keys[0]?.value).toBe('test-token');
  });

  test('a named DB key wins over the env value', async () => {
    config.GOOGLE_GENERATIVE_AI_API_KEY = 'test-token';
    sharedSecrets = {
      secrets: [{ secretId: 'sec-test', label: 'test key', value: 'test-db-value' }],
      coolingDown: false,
      withheld: 0,
    };
    const result = await resolveGatewayKeyValues({
      ...scope,
      providerId: 'google',
      name: 'GOOGLE_GENERATIVE_AI_API_KEY',
    });
    expect(result.store).toBe('named');
    expect(result.keys[0]?.value).toBe('test-db-value');
  });

  test('a legacy project secret wins over the env value', async () => {
    config.GOOGLE_GENERATIVE_AI_API_KEY = 'test-token';
    legacySecrets = [{ identifier: 'legacy-test', secretId: 'legacy-test', value: 'test-legacy-value' }];
    const result = await resolveGatewayKeyValues({
      ...scope,
      providerId: 'google',
      name: 'GOOGLE_GENERATIVE_AI_API_KEY',
    });
    expect(result.store).toBe('legacy');
    expect(result.keys[0]?.value).toBe('test-legacy-value');
  });

  test('no key anywhere resolves to store none', async () => {
    const result = await resolveGatewayKeyValues({
      ...scope,
      providerId: 'google',
      name: 'GOOGLE_GENERATIVE_AI_API_KEY',
    });
    expect(result.store).toBe('none');
    expect(result.keys).toHaveLength(0);
  });

  test('connectedGatewayKeyNames lists the env-connected name', async () => {
    config.GOOGLE_API_KEY = 'test-token';
    const names = await connectedGatewayKeyNames(scope);
    expect(names.has('GOOGLE_GENERATIVE_AI_API_KEY')).toBe(true);
    expect(names.has('GOOGLE_API_KEY')).toBe(true);
    delete config.GOOGLE_API_KEY;
    const empty = await connectedGatewayKeyNames(scope);
    expect(empty.has('GOOGLE_GENERATIVE_AI_API_KEY')).toBe(false);
  });
});

describe('resolveCandidates with the env fallback', () => {
  test('resolves google/gemini-2.5-flash from the env key', async () => {
    config.GOOGLE_GENERATIVE_AI_API_KEY = 'test-token';
    const candidates = await resolveCandidates(principal(), 'google/gemini-2.5-flash');
    expect(candidates).toHaveLength(1);
    const [candidate] = candidates;
    expect(candidate?.provider).toBe('google');
    expect(candidate?.kind).toBe('openai-compat');
    expect(candidate?.apiKey).toBe('test-token');
    expect(candidate?.baseUrl).toBe('https://generativelanguage.googleapis.com/v1beta/openai');
    expect(candidate?.billingMode).toBe('none');
    expect(candidate?.resolvedModel).toBe('gemini-2.5-flash');
  });

  test('throws provider_not_connected when no key exists anywhere', async () => {
    let thrown: unknown;
    try {
      await resolveCandidates(principal(), 'google/gemini-2.5-flash');
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(GatewayResolutionError);
    expect((thrown as GatewayResolutionError).code).toBe('provider_not_connected');
    expect((thrown as Error).message).toContain('No google API key is connected');
  });
});

describe('platform default model', () => {
  test('the configured default google/gemini-2.5-flash is returned untouched', () => {
    // The config default (config.ts: LLM_GATEWAY_DEFAULT_MODEL).
    config.LLM_GATEWAY_DEFAULT_MODEL = 'google/gemini-2.5-flash';
    expect(
      resolvePlatformDefaultModelId(config.LLM_GATEWAY_DEFAULT_MODEL as string, []),
    ).toBe('google/gemini-2.5-flash');
  });

  test('an empty configured default with nothing served stays empty', () => {
    expect(resolvePlatformDefaultModelId('', [])).toBe('');
  });
});
