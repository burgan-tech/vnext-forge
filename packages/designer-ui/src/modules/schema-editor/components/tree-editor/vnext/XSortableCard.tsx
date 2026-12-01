import { queryKeywordBlockedReason } from '../../../model/fieldProtection';
import { type JsonPointer } from '../../../model/jsonPointer';
import { useSchemaEditorStore } from '../../../useSchemaEditorStore';
import { useVNextEnabled } from '../../../hooks/useVNextEnabled';
import { VNextCardShell } from './VNextCardShell';

// Boolean toggle, no body controls. The vocab contract is:
//   - `x-sortable: true`  → field is sortable
//   - absent              → not sortable
// The card's toggle directly drives this: enable installs `true`,
// disable deletes the key.
const DEFAULT_VALUE = (): boolean => true;

interface XSortableCardProps {
  pointer: JsonPointer;
}

/**
 * `x-sortable` marks the field as sortable in tabular / list views.
 * Persisted shape: boolean `true`. Absent (card disabled) means the
 * field is not sortable.
 */
export function XSortableCard({ pointer }: XSortableCardProps) {
  const componentJson = useSchemaEditorStore((s) => s.componentJson);
  const { enabled, toggle } = useVNextEnabled(pointer, 'x-sortable', DEFAULT_VALUE);
  const blockedReason = queryKeywordBlockedReason(componentJson, pointer, 'x-sortable');

  return (
    <VNextCardShell
      xKey="x-sortable"
      title="Sortable"
      purpose="When enabled, this field is sortable in tabular / list views."
      enabled={enabled}
      onToggle={toggle}
      toggleDisabled={!enabled && blockedReason !== null}
      toggleDisabledReason={blockedReason ?? undefined}
      error={enabled && blockedReason ? blockedReason : undefined}>
      <p className="text-[10px] text-primary-text/65">
        Toggle off to remove the annotation (field becomes unsortable).
      </p>
    </VNextCardShell>
  );
}
