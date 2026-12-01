/**
 * Design-time mirror of the runtime's publish rules for the field-exposure
 * keywords `x-roles`, `x-masking` and `x-encryption` (runtime 0.0.108
 * `FieldMaskingDefinition`, vnext#1261 / vnext#1377, vnext
 * `docs/domain/field-masking.md` § Inside array items):
 *
 * - placement, all three keywords: a property reached through nested
 *   `properties` and object-form `items`, at any depth. An array adds no
 *   runtime path segment, so an element's property has the array's path plus
 *   its name (`documents.ssn`, shown as `documents[].ssn`). Under `$defs`,
 *   combinators, conditionals, `additionalProperties`, `patternProperties`,
 *   `prefixItems` or a tuple `items` the keyword is ignored at runtime;
 * - `x-masking` / active `x-encryption` (hash, encrypt) misplaced is an error;
 *   `x-roles` misplaced (also on an `items` schema itself, as a non-array, or
 *   twice on one runtime path) is a warning — it always published;
 * - the field is `type: "string"` (or `["string", "null"]`);
 * - one transform per field: no `x-masking` next to an active `x-encryption`;
 * - `hash` takes no `pattern`, `format`, `minLength`, `maxLength`, `enum`
 *   or `const`;
 * - neither combines with `x-filterOperators`, `x-sortable` or `x-indexed`,
 *   and a transform inside items may not sit below an ancestor (the array
 *   included) that declares one of them.
 *
 * Exemption-list shape (allow-only plain roles) is enforced by the editor.
 * A `source: "client"` encryption (vnext-schema 0.0.56) is sealed by the
 * client in transit; the runtime ignores it, so none of these rules apply.
 */
import { appendPointer, ROOT_POINTER, type JsonPointer } from './jsonPointer';
import { getNodeAt, getSchemaRoot } from './schemaNode';

export type ProtectionKeyword = 'x-masking' | 'x-encryption';

/** Where the runtime places a schema node (mirror of `FieldMaskingDefinition.Placement`). */
export interface ExposurePlacement {
  pointer: JsonPointer;
  /** Runtime rule key: dotted path, an array level adds no segment (`documents.ssn`). */
  path: string;
  /** Display path, an array level shown as `[]` (`documents[].ssn`). */
  display: string;
  /** False under $defs, combinators, conditionals, additionalProperties, prefixItems, a tuple items… */
  reachable: boolean;
  /** True below an array's object-form `items`. */
  inArray: boolean;
  /** True for the `items` schema node itself. */
  isItemsSchema: boolean;
  /** Display path of the nearest ancestor declaring x-filterOperators / x-sortable / x-indexed. */
  filteredAncestor: string | null;
}

export interface FieldExposureFinding {
  pointer: JsonPointer;
  keyword: 'x-roles' | ProtectionKeyword;
  severity: 'error' | 'warning';
  message: string;
}

const HASH_FORBIDDEN = ['pattern', 'format', 'minLength', 'maxLength', 'enum', 'const'] as const;
const DICTIONARY_KEYWORDS: ReadonlySet<string> = new Set(['$defs', 'definitions', 'patternProperties', 'dependentSchemas']);
const NOT_SUBSCHEMA: ReadonlySet<string> = new Set(['default', 'examples', 'enum', 'const']);

const UNREACHABLE_PLACES =
  "under $defs/$ref, combinators, conditional schemas, additionalProperties, patternProperties, prefixItems or a tuple 'items'";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isStringType(type: unknown): boolean {
  if (type === 'string') return true;
  return (
    Array.isArray(type) &&
    type.includes('string') &&
    type.every((t) => t === 'string' || t === 'null')
  );
}

/** True for `x-encryption` sealed by the client (`source: "client"`). */
export function isClientEncryption(value: unknown): boolean {
  return isRecord(value) && value.source === 'client';
}

/** `x-encryption` type when it transforms the value (`hash` / `encrypt`), else null. */
export function activeEncryptionType(node: Record<string, unknown> | null | undefined): 'hash' | 'encrypt' | null {
  const enc = node?.['x-encryption'];
  const type = isRecord(enc) ? enc.type : undefined;
  return type === 'hash' || type === 'encrypt' ? type : null;
}

/** Runtime `IsActiveEncryption`: an at-rest rule whose type is not `none`. */
function isActiveEncryption(value: unknown): boolean {
  if (value === undefined || isClientEncryption(value)) return false;
  const type = isRecord(value) ? value.type : undefined;
  return typeof type !== 'string' || type.toLowerCase() !== 'none';
}

/** True when the node transforms its value at runtime (x-masking or an active at-rest x-encryption). */
export function hasActiveTransform(node: Record<string, unknown> | null | undefined): boolean {
  if (!node) return false;
  return node['x-masking'] !== undefined || isActiveEncryption(node['x-encryption']);
}

/** Runtime `DeclaresFilterKeyword`. */
export function declaresQueryKeyword(node: Record<string, unknown> | null | undefined): boolean {
  if (!node) return false;
  const ops = node['x-filterOperators'];
  return (Array.isArray(ops) && ops.length > 0) || node['x-sortable'] === true || node['x-indexed'] === true;
}

/** Walks a schema the way the runtime's publish validator does and records every object node. */
export function analyzeFieldExposure(schemaRoot: unknown): Map<JsonPointer, ExposurePlacement> {
  const result = new Map<JsonPointer, ExposurePlacement>();
  const unreachable = (at: ExposurePlacement): ExposurePlacement => ({ ...at, reachable: false, isItemsSchema: false });

  const visit = (value: unknown, at: ExposurePlacement): void => {
    if (Array.isArray(value)) {
      value.forEach((child, index) => visit(child, { ...unreachable(at), pointer: appendPointer(at.pointer, index) }));
      return;
    }
    if (!isRecord(value)) return;
    result.set(at.pointer, at);

    const filteredAncestor = at.filteredAncestor ?? (declaresQueryKeyword(value) ? at.display : null);
    for (const [keyword, child] of Object.entries(value)) {
      const pointer = appendPointer(at.pointer, keyword);
      if (keyword === 'properties' && isRecord(child)) {
        for (const [name, propertySchema] of Object.entries(child)) {
          visit(propertySchema, {
            ...at,
            pointer: appendPointer(pointer, name),
            path: at.path === '' ? name : `${at.path}.${name}`,
            display: at.display === '' ? name : `${at.display}.${name}`,
            isItemsSchema: false,
            filteredAncestor,
          });
        }
      } else if (keyword === 'items' && isRecord(child) && at.path !== '') {
        // An array's elements, at the array's own path: reachable whenever the array is.
        visit(child, { ...at, pointer, display: `${at.display}[]`, inArray: true, isItemsSchema: true, filteredAncestor });
      } else if (
        (isRecord(child) || Array.isArray(child)) &&
        !keyword.startsWith('x-') &&
        !NOT_SUBSCHEMA.has(keyword)
      ) {
        if (DICTIONARY_KEYWORDS.has(keyword) && isRecord(child)) {
          for (const [name, entry] of Object.entries(child)) {
            visit(entry, { ...unreachable(at), pointer: appendPointer(pointer, name) });
          }
        } else {
          visit(child, { ...unreachable(at), pointer });
        }
      }
    }
  };

  visit(schemaRoot, {
    pointer: ROOT_POINTER,
    path: '',
    display: '',
    reachable: true,
    inArray: false,
    isItemsSchema: false,
    filteredAncestor: null,
  });
  return result;
}

const analysisCache = new WeakMap<object, Map<JsonPointer, ExposurePlacement>>();

/** Placement analysis of a schema component (`attributes.schema`), cached per document object. */
export function getFieldExposureAnalysis(
  componentJson: Record<string, unknown> | null | undefined,
): Map<JsonPointer, ExposurePlacement> {
  if (!componentJson) return new Map();
  const cached = analysisCache.get(componentJson);
  if (cached) return cached;
  const analysis = analyzeFieldExposure(getSchemaRoot(componentJson));
  analysisCache.set(componentJson, analysis);
  return analysis;
}

/**
 * Why the runtime would reject `keyword` on the node at `pointer`; empty when
 * it is fine or the keyword is absent. `x-encryption: none` is metadata only
 * and none of the transform rules apply to it.
 */
export function fieldProtectionIssues(
  componentJson: Record<string, unknown> | null | undefined,
  pointer: JsonPointer,
  keyword: ProtectionKeyword,
): string[] {
  if (!componentJson) return [];
  const node = getNodeAt(componentJson, pointer);
  if (node?.[keyword] === undefined) return [];
  if (keyword === 'x-encryption' && !isActiveEncryption(node[keyword])) return [];

  const at = getFieldExposureAnalysis(componentJson).get(pointer);
  if (!at?.reachable || at.path === '') {
    return [
      `${keyword} is only applied on properties reached through nested properties and object items — not the root or ${UNREACHABLE_PLACES}.`,
    ];
  }

  const issues: string[] = [];
  if (at.inArray && at.filteredAncestor !== null) {
    issues.push(
      `${keyword} inside array items cannot sit below '${at.filteredAncestor}', which declares x-filterOperators, x-sortable or x-indexed: a filter on it matches element fields and would expose the value.`,
    );
  }
  if (!isStringType(node.type)) {
    issues.push(`${keyword} needs type "string" (or ["string", "null"]).`);
  }
  const encryption = activeEncryptionType(node);
  if (keyword === 'x-masking' && isActiveEncryption(node['x-encryption'])) {
    issues.push('One transform per field: remove x-masking or set x-encryption type to none.');
  }
  if (keyword === 'x-encryption' && encryption === 'hash') {
    const present = HASH_FORBIDDEN.filter((k) => node[k] !== undefined);
    if (present.length > 0) {
      issues.push(`A hashed value cannot also declare ${present.join(', ')} (the stored digest would never match).`);
    }
  }
  const query = (['x-filterOperators', 'x-sortable', 'x-indexed'] as const).filter((k) =>
    k === 'x-filterOperators'
      ? Array.isArray(node[k]) && (node[k] as unknown[]).length > 0
      : node[k] === true,
  );
  if (query.length > 0) {
    issues.push(`${keyword} cannot be combined with ${query.join(', ')}.`);
  }
  return issues;
}

/**
 * Warnings the runtime logs at publish for `x-roles` on the node at `pointer`
 * (the publish still succeeds, but the declaration has no effect). Empty when
 * the keyword is absent, at the root, or where the runtime applies it.
 */
export function xRolesPlacementWarnings(
  componentJson: Record<string, unknown> | null | undefined,
  pointer: JsonPointer,
): string[] {
  return fieldExposureFindings(componentJson)
    .filter((f) => f.pointer === pointer && f.keyword === 'x-roles')
    .map((f) => f.message);
}

/**
 * Schema-wide findings that need more than one node: `x-roles` placement
 * warnings and two declarations landing on one runtime path (a node that is
 * both an object and an array). Per-node transform rules stay in
 * {@link fieldProtectionIssues}.
 */
export function fieldExposureFindings(
  componentJson: Record<string, unknown> | null | undefined,
): FieldExposureFinding[] {
  if (!componentJson) return [];
  const findings: FieldExposureFinding[] = [];
  const roleKeys = new Map<string, string>();
  const transformKeys = new Map<string, string>();

  const claim = (keys: Map<string, string>, at: ExposurePlacement, keyword: 'x-roles' | 'x-masking') => {
    const first = keys.get(at.path);
    if (first === undefined) {
      keys.set(at.path, at.display);
      return;
    }
    if (first === at.display) return;
    const label = keyword === 'x-roles' ? 'x-roles' : 'x-masking / x-encryption';
    findings.push({
      pointer: at.pointer,
      keyword,
      severity: keyword === 'x-roles' ? 'warning' : 'error',
      message: `${label} is also declared at '${first}', which is the same path at runtime (an array level adds no segment); declare it once.`,
    });
  };

  for (const at of getFieldExposureAnalysis(componentJson).values()) {
    const node = getNodeAt(componentJson, at.pointer);
    if (!node) continue;

    if (node['x-roles'] !== undefined && at.path !== '') {
      const warn = (message: string) =>
        findings.push({ pointer: at.pointer, keyword: 'x-roles', severity: 'warning', message });
      if (!at.reachable) {
        warn(
          `x-roles has no effect here: the runtime applies it only on properties reached through nested properties and object items, not ${UNREACHABLE_PLACES}. The field is served to every caller.`,
        );
      } else if (at.isItemsSchema) {
        warn(
          `x-roles has no effect on an array's items schema. Declare it on the array property ('${at.display.slice(0, -2)}') to hide the array, or on an item property to hide that field in every element.`,
        );
      } else if (!Array.isArray(node['x-roles'])) {
        warn('x-roles must be an array of grants; as it is, the field is hidden from every caller.');
      } else {
        claim(roleKeys, at, 'x-roles');
      }
    }

    if (hasActiveTransform(node) && at.reachable && at.path !== '') claim(transformKeys, at, 'x-masking');
  }
  return findings;
}

/**
 * Display paths of the masked or encrypted array-item fields at or below the
 * node at `pointer`. While any exist the runtime refuses `x-filterOperators`,
 * `x-sortable` and `x-indexed` on that node (a containment filter matches
 * element fields and would confirm the hidden value).
 */
export function protectedItemFieldsBelow(
  componentJson: Record<string, unknown> | null | undefined,
  pointer: JsonPointer,
): string[] {
  if (!componentJson) return [];
  const prefix = `${pointer}/`;
  const out: string[] = [];
  for (const at of getFieldExposureAnalysis(componentJson).values()) {
    if (!at.reachable || !at.inArray || !at.pointer.startsWith(prefix)) continue;
    if (hasActiveTransform(getNodeAt(componentJson, at.pointer))) out.push(at.display);
  }
  return out;
}

/** User-facing reason a query keyword cannot be set on the node at `pointer`; null when it can. */
export function queryKeywordBlockedReason(
  componentJson: Record<string, unknown> | null | undefined,
  pointer: JsonPointer,
  keyword: 'x-filterOperators' | 'x-sortable' | 'x-indexed',
): string | null {
  const below = protectedItemFieldsBelow(componentJson, pointer);
  if (below.length === 0) return null;
  return `${keyword} is refused here: array items below hold masked or encrypted fields (${below.join(', ')}), and a filter on this node would match them and expose the value.`;
}
