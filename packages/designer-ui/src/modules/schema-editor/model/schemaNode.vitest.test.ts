import { describe, expect, it } from 'vitest';

import { childPropertiesPointer } from './schemaNode';

const component = (properties: Record<string, unknown>) => ({
  attributes: { schema: { type: 'object', properties } },
});

describe('childPropertiesPointer', () => {
  it('returns the node itself for an object', () => {
    const json = component({ customer: { type: 'object', properties: { name: { type: 'string' } } } });
    expect(childPropertiesPointer(json, '/properties/customer')).toBe('/properties/customer');
  });

  it('returns the element schema for an array of objects, through arrays of arrays', () => {
    const json = component({
      documents: { type: 'array', items: { type: 'object', properties: { ssn: { type: 'string' } } } },
      grid: { type: 'array', items: { type: 'array', items: { type: 'object', properties: { cell: { type: 'string' } } } } },
    });
    expect(childPropertiesPointer(json, '/properties/documents')).toBe('/properties/documents/items');
    expect(childPropertiesPointer(json, '/properties/grid')).toBe('/properties/grid/items/items');
  });

  it('is null for scalars, scalar items and tuple items', () => {
    const json = component({
      name: { type: 'string' },
      codes: { type: 'array', items: { type: 'string' } },
      pair: { type: 'array', prefixItems: [{ type: 'object', properties: { a: {} } }] },
    });
    expect(childPropertiesPointer(json, '/properties/name')).toBeNull();
    expect(childPropertiesPointer(json, '/properties/codes')).toBeNull();
    expect(childPropertiesPointer(json, '/properties/pair')).toBeNull();
  });
});
