import { describe, expect, it } from 'vitest';

import {
  analyzeFieldExposure,
  fieldExposureFindings,
  fieldProtectionIssues,
  protectedItemFieldsBelow,
  queryKeywordBlockedReason,
  xRolesPlacementWarnings,
} from './fieldProtection';

const component = (props: Record<string, unknown>, root: Record<string, unknown> = {}) => ({
  attributes: { type: 'schema', schema: { type: 'object', properties: props, ...root } },
});
const at = (name: string) => `/properties/${name}`;

describe('fieldProtectionIssues (runtime 0.0.99 publish rules)', () => {
  it('accepts masking on a string field', () => {
    const json = component({ iban: { type: 'string', 'x-masking': { operator: 'mask' } } });
    expect(fieldProtectionIssues(json, at('iban'), 'x-masking')).toEqual([]);
  });

  it('applies no at-rest rule to client encryption', () => {
    const json = component({
      pin: { type: 'integer', 'x-sortable': true, 'x-encryption': { source: 'client', key: 'k', algorithm: 'RSA-OAEP-256' } },
    });
    expect(fieldProtectionIssues(json, at('pin'), 'x-encryption')).toEqual([]);
  });

  it('accepts a nullable string', () => {
    const json = component({ iban: { type: ['string', 'null'], 'x-encryption': { type: 'encrypt' } } });
    expect(fieldProtectionIssues(json, at('iban'), 'x-encryption')).toEqual([]);
  });

  it('rejects a non-string field', () => {
    const json = component({ n: { type: 'number', 'x-masking': { operator: 'mask' } } });
    expect(fieldProtectionIssues(json, at('n'), 'x-masking').join()).toContain('type "string"');
  });

  it('rejects masking next to an active encryption, not next to none', () => {
    const both = component({ s: { type: 'string', 'x-masking': { operator: 'mask' }, 'x-encryption': { type: 'hash' } } });
    expect(fieldProtectionIssues(both, at('s'), 'x-masking').join()).toContain('One transform per field');
    const none = component({ s: { type: 'string', 'x-masking': { operator: 'mask' }, 'x-encryption': { type: 'none' } } });
    expect(fieldProtectionIssues(none, at('s'), 'x-masking')).toEqual([]);
  });

  it('rejects hash with format constraints', () => {
    const json = component({ s: { type: 'string', pattern: '^a', maxLength: 3, 'x-encryption': { type: 'hash' } } });
    expect(fieldProtectionIssues(json, at('s'), 'x-encryption').join()).toContain('pattern, maxLength');
  });

  it('rejects combining with query keywords', () => {
    const json = component({ s: { type: 'string', 'x-sortable': true, 'x-masking': { operator: 'mask' } } });
    expect(fieldProtectionIssues(json, at('s'), 'x-masking').join()).toContain('x-sortable');
  });

  it('is silent when the keyword is absent', () => {
    expect(fieldProtectionIssues(component({ s: { type: 'number' } }), at('s'), 'x-masking')).toEqual([]);
  });
});

/** The handoff example of vnext#1377 (docs/integration/vnext-forge/array-item-field-protection.md). */
const DOCUMENTS = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      addedBy: { type: 'string', 'x-roles': [{ role: 'auditor', grant: 'allow' }] },
      iban: {
        type: 'string',
        'x-masking': { operator: 'mask', params: { keepFirst: 2, keepLast: 4 }, roles: [{ role: 'auditor', grant: 'allow' }] },
      },
      ssn: { type: 'string', 'x-encryption': { type: 'encrypt', roles: [{ role: 'auditor', grant: 'allow' }] } },
    },
  },
};
const ITEM = '/properties/documents/items/properties';

describe('field protection inside array items (runtime 0.0.108, vnext#1261)', () => {
  it('accepts the handoff example without an error or warning', () => {
    const json = component({ documents: DOCUMENTS });
    expect(fieldProtectionIssues(json, `${ITEM}/iban`, 'x-masking')).toEqual([]);
    expect(fieldProtectionIssues(json, `${ITEM}/ssn`, 'x-encryption')).toEqual([]);
    expect(fieldExposureFindings(json)).toEqual([]);
  });

  it('keys an item field by the array path, displayed with []', () => {
    const at = analyzeFieldExposure(component({ documents: DOCUMENTS }).attributes.schema).get(`${ITEM}/ssn`);
    expect(at).toMatchObject({ path: 'documents.ssn', display: 'documents[].ssn', reachable: true, inArray: true });
  });

  it('accepts arrays of arrays and a scalar items schema', () => {
    const json = component({
      grid: {
        type: 'array',
        items: { type: 'array', items: { type: 'object', properties: { cell: { type: 'string', 'x-masking': { operator: 'mask' } } } } },
      },
      codes: { type: 'array', items: { type: 'string', 'x-encryption': { type: 'hash' } } },
    });
    expect(fieldProtectionIssues(json, '/properties/grid/items/items/properties/cell', 'x-masking')).toEqual([]);
    expect(fieldProtectionIssues(json, '/properties/codes/items', 'x-encryption')).toEqual([]);
  });

  it('rejects a root-level items schema and a tuple items', () => {
    const rootItems = {
      attributes: {
        schema: { type: 'array', items: { type: 'object', properties: { s: { type: 'string', 'x-masking': { operator: 'mask' } } } } },
      },
    };
    expect(fieldProtectionIssues(rootItems, '/items/properties/s', 'x-masking').join()).toContain('only applied on properties');
    const tuple = component({ t: { type: 'array', prefixItems: [{ type: 'string', 'x-masking': { operator: 'mask' } }] } });
    expect(fieldProtectionIssues(tuple, '/properties/t/prefixItems/0', 'x-masking').join()).toContain('prefixItems');
  });

  it('rejects $defs and combinators, ignores x-encryption none there', () => {
    const json = component(
      {},
      {
        $defs: { d: { type: 'string', 'x-masking': { operator: 'mask' }, 'x-encryption': { type: 'none' } } },
        allOf: [{ properties: { s: { type: 'string', 'x-encryption': { type: 'encrypt' } } } }],
      },
    );
    expect(fieldProtectionIssues(json, '/$defs/d', 'x-masking')).toHaveLength(1);
    expect(fieldProtectionIssues(json, '/$defs/d', 'x-encryption')).toEqual([]);
    expect(fieldProtectionIssues(json, '/allOf/0/properties/s', 'x-encryption')).toHaveLength(1);
  });

  it('accepts a protected field whose parent also has a combinator (only the combinator branch is unreachable)', () => {
    const json = component({
      c: { type: 'object', allOf: [{}], properties: { s: { type: 'string', 'x-masking': { operator: 'mask' } } } },
    });
    expect(fieldProtectionIssues(json, '/properties/c/properties/s', 'x-masking')).toEqual([]);
  });

  it('rejects a transform inside items below a filtered ancestor, the array included', () => {
    const onArray = component({ documents: { ...DOCUMENTS, 'x-filterOperators': ['includes'] } });
    expect(fieldProtectionIssues(onArray, `${ITEM}/iban`, 'x-masking').join()).toContain("below 'documents'");
    const above = component({ customer: { type: 'object', 'x-sortable': true, properties: { documents: DOCUMENTS } } });
    expect(
      fieldProtectionIssues(above, '/properties/customer/properties/documents/items/properties/ssn', 'x-encryption').join(),
    ).toContain("below 'customer'");
    // Outside arrays a filtered ancestor is fine (only the field itself may not be filtered).
    const plain = component({
      c: { type: 'object', 'x-sortable': true, properties: { s: { type: 'string', 'x-masking': { operator: 'mask' } } } },
    });
    expect(fieldProtectionIssues(plain, '/properties/c/properties/s', 'x-masking')).toEqual([]);
  });

  it('blocks query keywords on the array and its ancestors while an item field is protected', () => {
    const json = component({ customer: { type: 'object', properties: { documents: DOCUMENTS } } });
    expect(protectedItemFieldsBelow(json, '/properties/customer/properties/documents')).toEqual([
      'customer.documents[].iban',
      'customer.documents[].ssn',
    ]);
    expect(queryKeywordBlockedReason(json, '/properties/customer', 'x-filterOperators')).toContain('customer.documents[].iban');
    expect(
      queryKeywordBlockedReason(json, '/properties/customer/properties/documents/items/properties/title', 'x-sortable'),
    ).toBeNull();
    const unprotected = component({ tags: { type: 'array', items: { type: 'object', properties: { t: { type: 'string' } } } } });
    expect(queryKeywordBlockedReason(unprotected, '/properties/tags', 'x-filterOperators')).toBeNull();
  });
});

describe('x-roles placement warnings (runtime 0.0.108)', () => {
  const grant = [{ role: 'auditor', grant: 'allow' }];

  it('warns under $defs and combinators', () => {
    const json = component(
      { customer: { type: 'object', $defs: { d: { type: 'string', 'x-roles': grant } } } },
      { anyOf: [{ properties: { s: { 'x-roles': grant } } }] },
    );
    expect(xRolesPlacementWarnings(json, '/properties/customer/$defs/d').join()).toContain('no effect');
    expect(xRolesPlacementWarnings(json, '/anyOf/0/properties/s').join()).toContain('no effect');
    // Like the runtime, a declaration that resolves to the root path (here $defs at the root) is not reported.
    const rootDefs = component({}, { $defs: { d: { type: 'string', 'x-roles': grant } } });
    expect(xRolesPlacementWarnings(rootDefs, '/$defs/d')).toEqual([]);
  });

  it('warns on an items schema itself and names the array', () => {
    const json = component({ documents: { type: 'array', items: { type: 'object', 'x-roles': grant } } });
    expect(xRolesPlacementWarnings(json, '/properties/documents/items').join()).toContain("'documents'");
  });

  it('warns on a non-array value', () => {
    const json = component({ s: { type: 'string', 'x-roles': { role: 'a' } } });
    expect(xRolesPlacementWarnings(json, '/properties/s').join()).toContain('array of grants');
  });

  it('warns when two declarations land on one runtime path', () => {
    const json = component({
      both: {
        type: ['object', 'array'],
        properties: { s: { type: 'string', 'x-roles': grant } },
        items: { type: 'object', properties: { s: { type: 'string', 'x-roles': grant } } },
      },
    });
    const findings = fieldExposureFindings(json);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ pointer: '/properties/both/items/properties/s', severity: 'warning' });
    expect(findings[0].message).toContain("'both.s'");
  });

  it('is silent at the root and on reachable properties, items included', () => {
    const json = { attributes: { schema: { type: 'object', 'x-roles': grant, properties: { documents: DOCUMENTS } } } };
    expect(fieldExposureFindings(json)).toEqual([]);
  });
});
