import { Label } from './label';
import type { MappingCodeRef } from './mapping';
import type { ErrorBoundary } from './error-boundary';
import type { TaskMappingBlock } from './state';

export interface TaskDefinition {
  key: string;
  version: string;
  domain: string;
  flow: string;
  flowVersion?: string;
  tags?: string[];
  attributes: {
    type: string;
    config: Record<string, unknown>;
    labels?: Label[];
  };
}

export interface HttpTaskConfig {
  /** HTTP method (required) */
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  /** Request URL (required) */
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  /**
   * Body sent verbatim as UTF-8 text (vnext-schema 0.0.62). Non-empty wins over `body`;
   * not sent on GET. Multipart parts added by a mapping script win over both (runtime 0.0.107).
   */
  rawBody?: string;
  /** Content-Type header for the request body (e.g. "application/json"). Optional. */
  contentType?: string;
  /** Default: 30 */
  timeoutSeconds?: number;
  /** Default: true */
  validateSsl?: boolean;
  /** Status codes treated as successful, e.g. "403", "4xx" */
  acceptedStatusCodes?: string[];
}

export interface NotificationTaskConfig {
  channels?: string[];
  /** Default: true */
  includeStateChannel?: boolean;
}

export interface SoapTaskConfig {
  /** SOAP endpoint URL (required) */
  url: string;
  /** SOAPAction value */
  soapAction?: string;
  /** Default: "1.1" */
  soapVersion?: '1.1' | '1.2';
  /** Raw XML SOAP envelope template */
  body?: string | null;
  headers?: Record<string, string> | null;
  /** Default: 30 */
  timeoutSeconds?: number;
  /** Default: true */
  validateSsl?: boolean;
  /** Status codes treated as successful, e.g. "500", "5xx", "50x" */
  acceptedStatusCodes?: string[];
}

export interface DaprServiceTaskConfig {
  /** Dapr App ID (required) */
  appId: string;
  /** Method name to invoke (required) */
  methodName: string;
  /** HTTP verb (required). Default: "POST" */
  httpVerb: string;
  body?: unknown;
  headers?: Record<string, string>;
  queryString?: string;
  /** Default: 30 */
  timeoutSeconds?: number;
  /** Status codes treated as successful, e.g. "403", "4xx" */
  acceptedStatusCodes?: string[];
}

export interface DaprPubSubTaskConfig {
  /** PubSub name (required) */
  pubSubName: string;
  /** Topic name (required) */
  topic: string;
  data?: unknown;
  metadata?: Record<string, string>;
}

export interface DaprBindingTaskConfig {
  /** Binding name (required) */
  bindingName: string;
  /** Operation name (required) */
  operation: string;
  data?: unknown;
  metadata?: Record<string, string>;
}

export interface StartTaskConfig {
  /** Domain of the target workflow (required) */
  triggerDomain: string;
  /** Flow name of the target workflow (required) */
  triggerFlow: string;
  body?: unknown;
  /** Default: false */
  triggerSync?: boolean;
  triggerVersion?: string;
  triggerKey?: string;
  triggerTags?: string[];
  /** Default: false */
  useDapr?: boolean;
  /** Default: true */
  validateSsl?: boolean;
  headers?: Record<string, string>;
  /** Default: 30 */
  timeoutSeconds?: number;
  /** Status codes treated as successful, e.g. "403", "4xx" */
  acceptedStatusCodes?: string[];
}

export interface DirectTriggerTaskConfig {
  /** Transition name to execute (required) */
  transitionName: string;
  /** Domain of the target workflow (required) */
  triggerDomain: string;
  /** Flow name of the target workflow (required) */
  triggerFlow: string;
  triggerKey?: string;
  triggerInstanceId?: string;
  /** Default: false */
  triggerSync?: boolean;
  triggerTags?: string[];
  body?: unknown;
  /** Default: false */
  useDapr?: boolean;
  /** Default: true */
  validateSsl?: boolean;
  headers?: Record<string, string>;
  /** Default: 30 */
  timeoutSeconds?: number;
  /** Status codes treated as successful, e.g. "403", "4xx" */
  acceptedStatusCodes?: string[];
}

export interface SubProcessTaskConfig {
  /** Domain of the target workflow (required) */
  triggerDomain: string;
  /** Flow name of the target workflow (required) */
  triggerFlow: string;
  triggerKey?: string;
  triggerVersion?: string;
  /** Default: false */
  triggerSync?: boolean;
  body?: unknown;
  triggerTags?: string[];
  /** Default: false */
  useDapr?: boolean;
  /** Default: true */
  validateSsl?: boolean;
  headers?: Record<string, string>;
  /** Default: 30 */
  timeoutSeconds?: number;
  /** Status codes treated as successful, e.g. "403", "4xx" */
  acceptedStatusCodes?: string[];
}

export interface GetInstancesTaskConfig {
  /** Domain of the target workflow (required) */
  triggerDomain: string;
  /** Flow name of the target workflow (required) */
  triggerFlow: string;
  /** Default: 1 */
  page?: number;
  /** Default: 10 */
  pageSize?: number;
  sort?: string;
  filter?: string;
  /** Default: false */
  useDapr?: boolean;
  /** Default: true */
  validateSsl?: boolean;
  headers?: Record<string, string>;
  /** Default: 30 */
  timeoutSeconds?: number;
  /** Status codes treated as successful, e.g. "403", "4xx" */
  acceptedStatusCodes?: string[];
}

export interface StateStoreTaskConfig {
  /** Command to execute (required) */
  command: 'get' | 'set' | 'delete';
  /** Dapr state store component name. Empty → runtime DAPR_STATE_STORE_NAME */
  storeName?: string;
  /** Cache key targeted by get, set and single-key delete */
  key?: string;
  /** Keys for bulk delete */
  keys?: string[];
  /** Dapr state Query API filter (JSON) for tag/pattern based delete */
  query?: Record<string, unknown>;
  /** Value written by set (any JSON value) */
  value?: unknown;
  /** Time-to-live in seconds applied on set */
  ttlInSeconds?: number;
  /** ETag for optimistic concurrency on read/write */
  etag?: string;
  concurrency?: 'FirstWrite' | 'LastWrite';
  consistency?: 'Eventual' | 'Strong';
  /** Additional metadata passed to the Dapr state store operation */
  metadata?: Record<string, unknown>;
}

export interface TaskReference {
  key: string;
  domain: string;
  /** Defaults to "sys-tasks" when omitted */
  flow?: 'sys-tasks';
  version: string;
}

/** ScriptCode shape as authored inline in task configs. */
export interface TaskScriptCode {
  /** 'G' = Global, 'L' = Local */
  type?: 'G' | 'L';
  location?: string;
  /** Inline script code; a sys-mappings reference object when encoding is REF. */
  code?: string | MappingCodeRef;
  encoding?: 'B64' | 'NAT' | 'REF';
}

export interface CacheAsideTaskConfig {
  /**
   * Cache key: a literal string, or a ScriptCode — `location:
   * 'dynamicExpresso'` is a Dynamic Expresso expression, any other location a
   * C# `ICacheKeyMapping`. Optional when the task-level mapping calls
   * `SetCacheKey`.
   */
  key?: string | TaskScriptCode;
  /** Dapr state store name. Empty → runtime DAPR_STATE_STORE_NAME */
  storeName?: string;
  /** TTL seconds; absent or 0 → no expiry */
  ttlInSeconds?: number;
  consistency?: 'Eventual' | 'Strong';
  /** Task executed on a cache miss (required) */
  sourceTask: TaskReference;
  /**
   * The source task's own `IMapping` (InputHandler before the call,
   * OutputHandler after). Its output is what gets cached. Mutually exclusive
   * with `sourceInput` / `sourceOutput`.
   */
  sourceMapping?: TaskScriptCode;
  /** Declarative source-task request shaping (same shape as a binding's `input`). Not with `sourceMapping`. */
  sourceInput?: TaskMappingBlock;
  /** Declarative source-task result shaping (same shape as a binding's `output`). Not with `sourceMapping`. */
  sourceOutput?: TaskMappingBlock;
  /**
   * @deprecated Removed in runtime 0.0.99 / vnext-schema 0.0.55 (rejected by
   * the schema, ignored by the runtime). Kept only so editors can detect and
   * migrate it into `key`.
   */
  keyExpression?: TaskScriptCode;
  /** Default: true */
  bypassOnCacheError?: boolean;
  /** Default: false */
  forceRefresh?: boolean;
}

export interface GetInstanceTaskConfig {
  /** Target workflow domain (required) */
  domain: string;
  /** Target workflow name (required) */
  flow: string;
  key?: string;
  /** GUID */
  instanceId?: string;
  extensions?: string[];
  /** Default: false */
  useDapr?: boolean;
  /** Default: true */
  validateSsl?: boolean;
  headers?: Record<string, string>;
  /** Default: 30 */
  timeoutSeconds?: number;
  /** Status codes treated as successful, e.g. "403", "4xx" */
  acceptedStatusCodes?: string[];
}

export interface DaprConversationTaskConfig {
  /** Dapr conversation component name, e.g. "openai" (required) */
  componentName: string;
  /** Conversation inputs — JSON array of role/content messages */
  inputs?: unknown[];
  /** Provider-specific string parameters (model, maxTokens, …) */
  parameters?: Record<string, string>;
  /** Dapr component metadata */
  metadata?: Record<string, string>;
  contextId?: string;
  temperature?: number;
  scrubPII?: boolean;
  /** Default: 30 */
  timeoutSeconds?: number;
}

export type FanOutJoinPolicy = 'all' | 'allSettled' | 'quorum' | 'firstSuccess';

/** Inner task run once per item. All four parts are required by the runtime. */
export interface FanOutInnerTaskReference {
  key: string;
  domain: string;
  flow: string;
  version: string;
}

export interface FanOutExecutionConfig {
  /** Batch-local concurrency cap. Default: 4 */
  maxDegreeOfParallelism?: number;
  /** Per-item deadline; must be <= batchTimeoutSeconds. Default: 30 */
  itemTimeoutSeconds?: number;
  /** Whole-batch deadline. Default: 120 */
  batchTimeoutSeconds?: number;
}

export interface FanOutJoinConfig {
  /** Default: allSettled */
  policy?: FanOutJoinPolicy;
  /** Required when policy is quorum; ignored otherwise */
  minSuccess?: number;
  /** Instance-data key the default output packaging writes under. Default: fanOutResults */
  resultKey?: string;
  /** No-op in inline mode (results are always index-ordered); reserved for durable mode. Default: true */
  ordered?: boolean;
}

/** FanOut task (type 21): resolve a collection at runtime, run `task` once per item in parallel, join the results. */
export interface FanOutTaskConfig {
  /** Only "inline" is supported by the runtime. Default: inline */
  mode?: 'inline';
  /** "$."-rooted dot path to the item array. Mutually exclusive with an ItemSelector override in the workflow mapping. */
  itemsPath?: string;
  /** Reporting label for logs/traces only; plays no role in input binding */
  itemAlias?: string;
  /** Inner task reference (required) */
  task: FanOutInnerTaskReference;
  execution?: FanOutExecutionConfig;
  join?: FanOutJoinConfig;
  /** Per-item error boundary, applied independently to every item */
  errorBoundary?: ErrorBoundary;
}

export interface GetInstanceDataTaskConfig {
  /** Domain of the target workflow (required) */
  triggerDomain: string;
  /** Flow name of the target workflow (required) */
  triggerFlow: string;
  /** Flow key (required when triggerInstanceId is absent) */
  triggerKey?: string;
  /** Instance ID (required when triggerKey is absent) */
  triggerInstanceId?: string;
  extensions?: string[];
  /** Default: false */
  useDapr?: boolean;
  /** Default: true */
  validateSsl?: boolean;
  headers?: Record<string, string>;
  /** Default: 30 */
  timeoutSeconds?: number;
  /** Status codes treated as successful, e.g. "403", "4xx" */
  acceptedStatusCodes?: string[];
}

/** `handler` pattern of a Python Task (type 23), vnext-schema 0.0.59. */
export const PYTHON_TASK_HANDLER_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/;
export const PYTHON_TASK_TIMEOUT_MIN_SECONDS = 1;
export const PYTHON_TASK_TIMEOUT_MAX_SECONDS = 50;
/** Applied by the runtime when `timeoutSeconds` is absent. */
export const PYTHON_TASK_DEFAULT_TIMEOUT_SECONDS = 30;

/**
 * Python Task (type 23) config. Closed: the runtime calls `handler` in the
 * domain's Python runtime container; the former `script` / `executionMode`
 * fields are rejected at publish.
 */
export interface PythonTaskConfig {
  handler: string;
  /** Any JSON value, passed to the handler. */
  input?: unknown;
  /** 1–50; absent means {@link PYTHON_TASK_DEFAULT_TIMEOUT_SECONDS}. */
  timeoutSeconds?: number;
}
