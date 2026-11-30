import type { MappingCode } from './mapping';
import type { ResourceReference } from './state';

/** A view binding with optional rule, used by Transition and State. */
export interface ViewBinding {
  rule?: MappingCode;
  view: ResourceReference;
  loadData?: boolean;
  extensions?: string[];
}

/**
 * `loadData` the runtime assumes for a transition view binding that declares none,
 * and the value Forge writes on a new transition binding. Runtime 0.0.107
 * (vnext#1319) honours a declared `loadData: false` (the form opens empty);
 * before, a transition form always opened pre-filled.
 */
export const TRANSITION_VIEW_DEFAULT_LOAD_DATA = true;
