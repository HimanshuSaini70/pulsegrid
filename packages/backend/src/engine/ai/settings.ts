import fs from 'node:fs';
import path from 'node:path';
import { validateMonitorUrl } from '../../collector/ssrfGuard.js';
import type {
  AiActionScope,
  AiMode,
  AiProviderType,
  AiSettings,
  MaskedAiSettings,
  PersistedAiSettingsOverride,
  UpdateAiSettingsInput,
} from './types.js';

export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_OLLAMA_MODEL = 'qwen3:4b-instruct-2507-q4_K_M';
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
export const DEFAULT_MCP_URL = 'http://localhost:4102/mcp';
export const DEFAULT_AI_TIMEOUT_MS = 180_000;
export const DEFAULT_AI_MODE: AiMode = 'plan';
export const DEFAULT_MAX_ACTIONS_PER_TURN = 3;
export const ALL_ACTION_SCOPES: readonly AiActionScope[] = [
  'dashboards:write',
  'alerts:write',
  'silences:write',
  'uptime:write',
  'slos:write',
  'modules:write',
] as const;
export const DEFAULT_ACTION_SCOPES: readonly AiActionScope[] = [
  'dashboards:write',
  'alerts:write',
  'silences:write',
  'uptime:write',
  'slos:write',
] as const;

const VALID_PROVIDERS = new Set<AiProviderType>(['ollama', 'openai', 'none']);
const VALID_MODES = new Set<AiMode>(['readonly', 'plan', 'action']);
const VALID_SCOPES = new Set<AiActionScope>(ALL_ACTION_SCOPES);
const ENV_VAR_PATTERN = /\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g;
const MASK_SENTINEL_PATTERN = /^(?:\*{4,}.*|•+)$/;

export class AiValidationError extends Error {
  public readonly statusCode = 400;
  public readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = 'AiValidationError';
    this.field = field;
  }
}

export class MissingAiEnvVarError extends Error {
  public readonly varName: string;

  constructor(varName: string) {
    super(`Missing environment variable referenced in AI API key: ${varName}`);
    this.name = 'MissingAiEnvVarError';
    this.varName = varName;
  }
}

export function getAiSettingsFilePath(): string {
  const dataDir = path.resolve(process.env.DATA_DIR || './data');
  return path.join(dataDir, 'ai-settings.json');
}

export function defaultBaseUrlForProvider(provider: AiProviderType): string {
  if (provider === 'ollama') return DEFAULT_OLLAMA_BASE_URL;
  if (provider === 'openai') return DEFAULT_OPENAI_BASE_URL;
  return '';
}

export function defaultModelForProvider(provider: AiProviderType): string {
  if (provider === 'ollama') return DEFAULT_OLLAMA_MODEL;
  if (provider === 'openai') return DEFAULT_OPENAI_MODEL;
  return '';
}

export function containsEnvReference(value: string): boolean {
  ENV_VAR_PATTERN.lastIndex = 0;
  return ENV_VAR_PATTERN.test(value);
}

export function resolveApiKey(rawKey: string | undefined): string {
  if (!rawKey) return '';
  const trimmed = rawKey.trim();
  if (!trimmed) return '';
  return trimmed.replace(ENV_VAR_PATTERN, (_full, varName: string) => {
    const val = process.env[varName];
    if (val === undefined || val === '') {
      throw new MissingAiEnvVarError(varName);
    }
    return val;
  });
}

export function maskApiKey(rawKey: string | undefined): string {
  if (!rawKey) return '';
  const trimmed = rawKey.trim();
  if (!trimmed) return '';
  if (containsEnvReference(trimmed)) {
    return trimmed;
  }
  if (trimmed.length <= 4) {
    return '****';
  }
  return `****${trimmed.slice(-4)}`;
}

function isMaskedSentinel(submitted: string, existingRaw: string): boolean {
  const trimmed = submitted.trim();
  if (!trimmed) return false;
  if (existingRaw && trimmed === maskApiKey(existingRaw) && !containsEnvReference(existingRaw)) {
    return true;
  }
  return MASK_SENTINEL_PATTERN.test(trimmed);
}

function normalizeProvider(raw: unknown): AiProviderType {
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase() as AiProviderType;
    if (VALID_PROVIDERS.has(lower)) {
      return lower;
    }
  }
  return 'ollama';
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, '');
}

function clampMaxActionsPerTurn(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_MAX_ACTIONS_PER_TURN;
  return Math.min(5, Math.max(1, Math.floor(value)));
}

function normalizeModeFromEnv(): AiMode {
  const rawMode = process.env.PULSEGRID_AI_MODE?.trim().toLowerCase() as AiMode | undefined;
  if (rawMode && VALID_MODES.has(rawMode)) {
    return rawMode;
  }
  const rawAllowWrite = process.env.PULSEGRID_AI_ALLOW_WRITE?.trim().toLowerCase();
  if (rawAllowWrite === 'false') {
    return 'readonly';
  }
  if (rawAllowWrite === 'true') {
    return 'action';
  }
  return DEFAULT_AI_MODE;
}

function normalizeScopesList(raw: unknown): AiActionScope[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const deduped: AiActionScope[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && VALID_SCOPES.has(item as AiActionScope)) {
      const scope = item as AiActionScope;
      if (!deduped.includes(scope)) {
        deduped.push(scope);
      }
    }
  }
  return deduped;
}

function readEnvDefaults(): {
  provider: AiProviderType;
  baseUrl: string;
  model: string;
  apiKey: string;
  mode: AiMode;
  scopes: AiActionScope[];
  maxActionsPerTurn: number;
  allowWrite: boolean;
  timeoutMs: number;
  mcpUrl: string;
} {
  const provider = normalizeProvider(process.env.PULSEGRID_AI_PROVIDER);
  const rawBaseUrl = process.env.PULSEGRID_AI_BASE_URL?.trim() || '';
  const baseUrl = rawBaseUrl ? stripTrailingSlashes(rawBaseUrl) : defaultBaseUrlForProvider(provider);

  const rawModel = process.env.PULSEGRID_AI_MODEL?.trim() || '';
  const model = rawModel || defaultModelForProvider(provider);

  const apiKey = process.env.PULSEGRID_AI_API_KEY?.trim() || '';
  const mode = normalizeModeFromEnv();
  const allowWrite = mode !== 'readonly';
  const scopes = [...DEFAULT_ACTION_SCOPES];

  const parsedMaxActions = Number(process.env.PULSEGRID_AI_MAX_ACTIONS_PER_TURN);
  const maxActionsPerTurn =
    Number.isFinite(parsedMaxActions) && parsedMaxActions > 0
      ? clampMaxActionsPerTurn(parsedMaxActions)
      : DEFAULT_MAX_ACTIONS_PER_TURN;

  const parsedTimeout = Number(process.env.PULSEGRID_AI_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout > 0
      ? Math.floor(parsedTimeout)
      : DEFAULT_AI_TIMEOUT_MS;

  const rawMcpUrl = process.env.PULSEGRID_MCP_URL?.trim() || DEFAULT_MCP_URL;
  const mcpUrl = stripTrailingSlashes(rawMcpUrl);

  return {
    provider,
    baseUrl,
    model,
    apiKey,
    mode,
    scopes,
    maxActionsPerTurn,
    allowWrite,
    timeoutMs,
    mcpUrl,
  };
}

function loadPersistedOverrides(): PersistedAiSettingsOverride | null {
  const filePath = getAiSettingsFilePath();
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedAiSettingsOverride>;
    if (!parsed || typeof parsed !== 'object') return null;
    const parsedScopes = normalizeScopesList(parsed.scopes);
    return {
      version: 1,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
      ...(parsed.provider && VALID_PROVIDERS.has(parsed.provider)
        ? { provider: parsed.provider }
        : {}),
      ...(typeof parsed.baseUrl === 'string' ? { baseUrl: parsed.baseUrl } : {}),
      ...(typeof parsed.model === 'string' ? { model: parsed.model } : {}),
      ...(typeof parsed.apiKey === 'string' ? { apiKey: parsed.apiKey } : {}),
      ...(parsed.mode && VALID_MODES.has(parsed.mode) ? { mode: parsed.mode } : {}),
      ...(parsedScopes !== undefined ? { scopes: parsedScopes } : {}),
      ...(typeof parsed.maxActionsPerTurn === 'number' && Number.isFinite(parsed.maxActionsPerTurn)
        ? { maxActionsPerTurn: clampMaxActionsPerTurn(parsed.maxActionsPerTurn) }
        : {}),
      ...(typeof parsed.allowWrite === 'boolean' ? { allowWrite: parsed.allowWrite } : {}),
      ...(typeof parsed.timeoutMs === 'number' && Number.isFinite(parsed.timeoutMs) && parsed.timeoutMs > 0
        ? { timeoutMs: Math.floor(parsed.timeoutMs) }
        : {}),
    };
  } catch {
    return null;
  }
}

function writePersistedOverridesAtomic(overrides: PersistedAiSettingsOverride): void {
  const filePath = getAiSettingsFilePath();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const serialized = JSON.stringify(overrides, null, 2);
  const fd = fs.openSync(tmpPath, 'w', 0o600);
  try {
    fs.writeFileSync(fd, serialized, 'utf-8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, filePath);
  fs.chmodSync(filePath, 0o600);
}

export function getEffectiveAiSettings(): AiSettings {
  const env = readEnvDefaults();
  const persisted = loadPersistedOverrides();

  const provider: AiProviderType = persisted?.provider ?? env.provider;
  const providerSwitchedFromEnv = persisted?.provider !== undefined && persisted.provider !== env.provider;

  let baseUrl: string;
  if (persisted?.baseUrl !== undefined) {
    baseUrl = persisted.baseUrl ? stripTrailingSlashes(persisted.baseUrl) : defaultBaseUrlForProvider(provider);
  } else if (providerSwitchedFromEnv) {
    baseUrl = defaultBaseUrlForProvider(provider);
  } else {
    baseUrl = env.baseUrl;
  }

  let model: string;
  if (persisted?.model !== undefined) {
    model = persisted.model || defaultModelForProvider(provider);
  } else if (providerSwitchedFromEnv) {
    model =
      provider === 'openai' && (!process.env.PULSEGRID_AI_MODEL?.trim() || env.model === DEFAULT_OLLAMA_MODEL)
        ? DEFAULT_OPENAI_MODEL
        : defaultModelForProvider(provider);
  } else {
    model = env.model;
  }

  const apiKey = persisted?.apiKey !== undefined ? persisted.apiKey : env.apiKey;
  let mode: AiMode;
  if (persisted?.mode !== undefined) {
    mode = persisted.mode;
  } else if (persisted?.allowWrite !== undefined) {
    mode = persisted.allowWrite ? (env.mode === 'readonly' ? 'plan' : env.mode) : 'readonly';
  } else {
    mode = env.mode;
  }
  const allowWrite = mode !== 'readonly';
  const scopes = persisted?.scopes !== undefined ? [...persisted.scopes] : [...env.scopes];
  const maxActionsPerTurn =
    persisted?.maxActionsPerTurn !== undefined
      ? clampMaxActionsPerTurn(persisted.maxActionsPerTurn)
      : env.maxActionsPerTurn;
  const timeoutMs = persisted?.timeoutMs !== undefined ? persisted.timeoutMs : env.timeoutMs;

  return {
    provider,
    baseUrl,
    model,
    apiKey,
    mode,
    scopes,
    maxActionsPerTurn,
    allowWrite,
    timeoutMs,
    mcpUrl: env.mcpUrl,
  };
}

export function toMaskedAiSettings(settings: AiSettings): MaskedAiSettings {
  const maskedKey = maskApiKey(settings.apiKey);
  return {
    provider: settings.provider,
    baseUrl: settings.baseUrl,
    model: settings.model,
    apiKey: maskedKey,
    hasApiKey: Boolean(settings.apiKey && settings.apiKey.trim().length > 0),
    mode: settings.mode,
    scopes: [...settings.scopes],
    maxActionsPerTurn: settings.maxActionsPerTurn,
    allowWrite: settings.allowWrite,
    timeoutMs: settings.timeoutMs,
    mcpUrl: settings.mcpUrl,
  };
}

export function getMaskedAiSettings(): MaskedAiSettings {
  return toMaskedAiSettings(getEffectiveAiSettings());
}

export async function updateAiSettings(input: UpdateAiSettingsInput): Promise<MaskedAiSettings> {
  const current = getEffectiveAiSettings();
  const existingPersisted = loadPersistedOverrides();

  let nextProvider = current.provider;
  if (input.provider !== undefined) {
    if (typeof input.provider !== 'string' || !VALID_PROVIDERS.has(input.provider as AiProviderType)) {
      throw new AiValidationError("provider must be 'ollama', 'openai', or 'none'", 'provider');
    }
    nextProvider = input.provider;
  }

  const providerChanged = nextProvider !== current.provider;

  let nextBaseUrl: string | undefined = existingPersisted?.baseUrl;
  if (input.baseUrl !== undefined) {
    if (typeof input.baseUrl !== 'string') {
      throw new AiValidationError('baseUrl must be a string', 'baseUrl');
    }
    const trimmedUrl = input.baseUrl.trim();
    if (trimmedUrl === '') {
      nextBaseUrl = defaultBaseUrlForProvider(nextProvider);
    } else {
      await validateMonitorUrl(trimmedUrl);
      nextBaseUrl = stripTrailingSlashes(trimmedUrl);
    }
  } else if (providerChanged) {
    nextBaseUrl = defaultBaseUrlForProvider(nextProvider);
  }

  let nextModel: string | undefined = existingPersisted?.model;
  if (input.model !== undefined) {
    if (typeof input.model !== 'string') {
      throw new AiValidationError('model must be a string', 'model');
    }
    const trimmedModel = input.model.trim();
    if (trimmedModel.length > 200) {
      throw new AiValidationError('model must be at most 200 characters', 'model');
    }
    nextModel = trimmedModel || defaultModelForProvider(nextProvider);
  } else if (providerChanged) {
    if (nextProvider === 'openai' && (!current.model || current.model === DEFAULT_OLLAMA_MODEL)) {
      nextModel = DEFAULT_OPENAI_MODEL;
    } else if (nextProvider === 'ollama' && (!current.model || current.model === DEFAULT_OPENAI_MODEL)) {
      nextModel = DEFAULT_OLLAMA_MODEL;
    } else if (nextProvider === 'none') {
      nextModel = '';
    }
  }

  let nextApiKey: string | undefined = existingPersisted?.apiKey;
  if (input.apiKey !== undefined) {
    if (typeof input.apiKey !== 'string') {
      throw new AiValidationError('apiKey must be a string', 'apiKey');
    }
    const trimmedKey = input.apiKey.trim();
    if (trimmedKey === '') {
      nextApiKey = '';
    } else if (isMaskedSentinel(trimmedKey, current.apiKey)) {
      // Preserve existing stored/env key when client echoes back masked sentinel
      nextApiKey = existingPersisted?.apiKey;
    } else {
      nextApiKey = trimmedKey;
    }
  }

  let nextMode: AiMode | undefined = existingPersisted?.mode;
  let nextAllowWrite: boolean | undefined = existingPersisted?.allowWrite;
  if (input.mode !== undefined) {
    if (typeof input.mode !== 'string' || !VALID_MODES.has(input.mode as AiMode)) {
      throw new AiValidationError("mode must be 'readonly', 'plan', or 'action'", 'mode');
    }
    nextMode = input.mode;
    nextAllowWrite = nextMode !== 'readonly';
  } else if (input.allowWrite !== undefined) {
    if (typeof input.allowWrite !== 'boolean') {
      throw new AiValidationError('allowWrite must be a boolean', 'allowWrite');
    }
    nextAllowWrite = input.allowWrite;
    if (!input.allowWrite) {
      nextMode = 'readonly';
    } else if (current.mode === 'readonly') {
      nextMode = 'plan';
    }
  }

  let nextScopes: AiActionScope[] | undefined = existingPersisted?.scopes;
  if (input.scopes !== undefined) {
    if (!Array.isArray(input.scopes)) {
      throw new AiValidationError('scopes must be an array of valid action scopes', 'scopes');
    }
    const validatedScopes: AiActionScope[] = [];
    for (const rawScope of input.scopes) {
      if (typeof rawScope !== 'string' || !VALID_SCOPES.has(rawScope as AiActionScope)) {
        throw new AiValidationError(
          `Invalid action scope: ${String(rawScope)}. Valid scopes: ${ALL_ACTION_SCOPES.join(', ')}`,
          'scopes'
        );
      }
      const scope = rawScope as AiActionScope;
      if (!validatedScopes.includes(scope)) {
        validatedScopes.push(scope);
      }
    }
    nextScopes = validatedScopes;
  }

  let nextMaxActionsPerTurn: number | undefined = existingPersisted?.maxActionsPerTurn;
  if (input.maxActionsPerTurn !== undefined) {
    if (typeof input.maxActionsPerTurn !== 'number' || !Number.isFinite(input.maxActionsPerTurn)) {
      throw new AiValidationError('maxActionsPerTurn must be a finite number between 1 and 5', 'maxActionsPerTurn');
    }
    nextMaxActionsPerTurn = clampMaxActionsPerTurn(input.maxActionsPerTurn);
  }

  let nextTimeoutMs: number | undefined = existingPersisted?.timeoutMs;
  if (input.timeoutMs !== undefined) {
    if (
      typeof input.timeoutMs !== 'number' ||
      !Number.isFinite(input.timeoutMs) ||
      input.timeoutMs < 1000 ||
      input.timeoutMs > 600_000
    ) {
      throw new AiValidationError(
        'timeoutMs must be a number between 1000 and 600000',
        'timeoutMs'
      );
    }
    nextTimeoutMs = Math.floor(input.timeoutMs);
  }

  const toPersist: PersistedAiSettingsOverride = {
    version: 1,
    savedAt: new Date().toISOString(),
    provider: nextProvider,
    ...(nextBaseUrl !== undefined ? { baseUrl: nextBaseUrl } : {}),
    ...(nextModel !== undefined ? { model: nextModel } : {}),
    ...(nextApiKey !== undefined ? { apiKey: nextApiKey } : {}),
    ...(nextMode !== undefined ? { mode: nextMode } : {}),
    ...(nextScopes !== undefined ? { scopes: nextScopes } : {}),
    ...(nextMaxActionsPerTurn !== undefined ? { maxActionsPerTurn: nextMaxActionsPerTurn } : {}),
    ...(nextAllowWrite !== undefined ? { allowWrite: nextAllowWrite } : {}),
    ...(nextTimeoutMs !== undefined ? { timeoutMs: nextTimeoutMs } : {}),
  };

  writePersistedOverridesAtomic(toPersist);
  return getMaskedAiSettings();
}
