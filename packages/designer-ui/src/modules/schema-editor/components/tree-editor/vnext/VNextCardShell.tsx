import { type ReactNode, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

import { Badge } from '../../../../../ui/Badge';
import { Checkbox } from '../../../../../ui/Checkbox';
import { useFormReadOnly } from '../../../../../ui/FormReadOnlyContext';
import { cn } from '../../../../../lib/utils/cn';
import { VNextHelpLink } from './VNextHelpLink';

interface VNextCardShellProps {
  /** vNext keyword managed by this card (e.g. `x-labels`). */
  xKey: string;
  /** Friendly title shown in the header. */
  title: string;
  /** Single sentence describing what the keyword does. */
  purpose: string;
  /** Optional documentation URL — when present, a "?" link is rendered. */
  docHref?: string;
  /** Whether the keyword is currently set on the node. */
  enabled: boolean;
  /** Toggle handler — disabling deletes the keyword from the node. */
  onToggle: (next: boolean) => void;
  /** Body editor content; only rendered when `enabled` is true. */
  children: ReactNode;
  /** Optional inline validation message rendered under the body. */
  error?: ReactNode;
  /** Optional inline warning (accepted by the runtime, but worth knowing) rendered under the body. */
  warning?: ReactNode;
  /** Disables the toggle (e.g. when the keyword cannot apply to the node). */
  toggleDisabled?: boolean;
  /** Reason shown to the user when the toggle is disabled. */
  toggleDisabledReason?: string;
}

/**
 * Unified card shell used by every `x-*` editor. Provides a consistent
 * layout (collapsible header with title + purpose + help + enable toggle,
 * body slot, error footer) so the vNext tab feels uniform across cards.
 *
 * Disabling the toggle deletes the keyword entirely; enabling it relies
 * on the parent card to seed a default value via `useVNextEnabled`.
 */
export function VNextCardShell({
  xKey,
  title,
  purpose,
  docHref,
  enabled,
  onToggle,
  children,
  error,
  warning,
  toggleDisabled = false,
  toggleDisabledReason,
}: VNextCardShellProps) {
  const readOnly = useFormReadOnly();
  const [expandedState, setExpanded] = useState(enabled);
  // Read-only hosts render cards without remounting on selection changes, so
  // the seeded state cannot be trusted there: derive `expanded` from `enabled`
  // instead, so a set keyword always shows its content.
  const expanded = readOnly ? enabled : expandedState;
  const showBody = enabled && expanded;
  const toggleId = `vnext-toggle-${xKey}`;

  return (
    <section
      className={cn(
        'rounded-md border bg-primary-muted/20 transition-colors',
        enabled ? 'border-primary-border' : 'border-primary-border/40 opacity-90',
      )}
      aria-label={`${xKey} editor`}>
      <header className="flex flex-wrap items-start gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          disabled={!enabled}
          aria-label={expanded ? 'Collapse' : 'Expand'}
          aria-expanded={enabled && expanded}
          className={cn(
            'mt-0.5 grid size-4 place-items-center rounded text-primary-text/55',
            enabled && 'hover:text-primary-text',
            !enabled && 'opacity-40',
          )}>
          {showBody ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-mono text-[11px] text-primary-text/55">{xKey}</p>
            <h3 className="text-xs font-semibold">{title}</h3>
            {docHref ? <VNextHelpLink href={docHref} /> : null}
          </div>
          <p className="mt-0.5 text-[10px] text-primary-text/65">{purpose}</p>
        </div>

        <div
          className="flex items-center gap-2"
          title={toggleDisabled ? toggleDisabledReason : undefined}>
          {readOnly ? (
            // Read-only: a plain Set / Not set badge communicates the state
            // more honestly than a checkbox that cannot be toggled.
            <Badge variant={enabled ? 'secondary' : 'outline'} className="text-[10px]">
              {enabled ? 'Set' : 'Not set'}
            </Badge>
          ) : (
            <>
              <label htmlFor={toggleId} className="text-[10px] text-primary-text/65">
                {enabled ? 'Enabled' : 'Disabled'}
              </label>
              <Checkbox
                id={toggleId}
                checked={enabled}
                disabled={toggleDisabled}
                onCheckedChange={(value) => {
                  onToggle(value === true);
                }}
              />
            </>
          )}
        </div>
      </header>

      {showBody ? (
        <div className="space-y-3 border-t border-primary-border/40 px-3 py-3">{children}</div>
      ) : null}

      {warning ? (
        <p className="border-t border-warning-border bg-warning-surface px-3 py-1.5 text-[10px] text-warning-text">
          {warning}
        </p>
      ) : null}

      {error ? (
        <p className="border-t border-destructive-border/40 bg-destructive-muted/30 px-3 py-1.5 text-[10px] text-destructive-text">
          {error}
        </p>
      ) : null}
    </section>
  );
}
