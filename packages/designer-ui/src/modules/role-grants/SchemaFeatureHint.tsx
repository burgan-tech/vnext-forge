/** Minimum vnext-schema release for the runtime 0.0.99 constructs. */
export const SCHEMA_0_0_55 = '0.0.55';

/**
 * Minimum vnext-schema release for the runtime 0.0.100 constructs: schema roles
 * (`attributes.type` enum), role-gated annotations, `x-storage`, `x-computed`,
 * `x-order`, view hints and workflow `attributes.history`.
 */
export const SCHEMA_0_0_56 = '0.0.56';

/**
 * Minimum vnext-schema release for the runtime 0.0.102 constructs: workflow
 * `attributes.rowSecurity`, automatic transition `priority` and the
 * `x-storage` `transport` member.
 */
export const SCHEMA_0_0_58 = '0.0.58';

/** Minimum vnext-schema release that accepts the HTTP task `rawBody` (types 6 and 22). */
export const SCHEMA_0_0_62 = '0.0.62';

/**
 * Explains why a control is disabled: the project's pinned vnext-schema
 * predates the construct.
 */
export function SchemaFeatureHint({
  feature,
  schemaVersion,
  minimum = SCHEMA_0_0_55,
}: {
  feature: string;
  schemaVersion: string | undefined;
  minimum?: string;
}) {
  return (
    <p className="text-muted-foreground mt-0.5 text-[10px] leading-relaxed">
      {feature} needs vnext-schema {minimum} or later; this project uses{' '}
      {schemaVersion ?? 'an older version'}. Raise <code>schemaVersion</code> in <code>vnext.config.json</code> to
      enable it.
    </p>
  );
}
