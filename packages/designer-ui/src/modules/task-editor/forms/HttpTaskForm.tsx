import { runtimeAtLeast } from '@vnext-forge-studio/vnext-types';

import { useProjectStore } from '../../../store/useProjectStore';
import { Field } from '../../../ui/Field';
import { Input } from '../../../ui/Input';
import { KVEditor } from '../../../ui/KeyValueEditor';
import { Select } from '../../../ui/Select';
import { Textarea } from '../../../ui/Textarea';
// Import shared fields by direct path (not './shared') — the barrel drags
// store/transport deps; component-readonly relies on this staying lean.
import { AcceptedStatusCodesField } from './shared/AcceptedStatusCodesField.js';
import { BodyJsonField } from './shared/BodyJsonField.js';
import { ContentTypeField } from './shared/ContentTypeField.js';
import { SCHEMA_0_0_62, SchemaFeatureHint } from '../../role-grants/SchemaFeatureHint.js';

interface HttpTaskFormProps {
  config: Record<string, unknown>;
  onChange: (updater: (draft: any) => void) => void;
}

/** Runtime 0.0.99 (#1054, #1059): caller credentials and the request id travel with every task call. */
const CALLER_HEADERS_HINT =
  'Runtime 0.0.99 forwards the caller\u2019s sub, act_sub, position, client_id and role, plus X-Request-Id, when they are left empty here and in the input mapping.';

/** vnext-schema 0.0.62: `rawBody` is sent verbatim; multipart parts come only from a mapping script (runtime 0.0.107). */
const RAW_BODY_HINT =
  'Sent verbatim as UTF-8 text (e.g. XML or form-urlencoded) and takes precedence over Body when not empty. Not sent on GET. For multipart/form-data, add parts in the mapping script with HttpTask.AddMultipartFile / AddMultipartField; any part overrides Raw Body, Body and Content-Type.';

export function HttpTaskForm({ config, onChange }: HttpTaskFormProps) {
  const headers = config.headers as Record<string, string> | undefined;
  const headerPairs = headers
    ? Object.entries(headers).map(([key, value]) => ({ key, value }))
    : [];
  const rawBody = typeof config.rawBody === 'string' ? config.rawBody : '';
  const schemaVersion = useProjectStore((s) => s.vnextConfig?.schemaVersion);
  // Older pinned schemas close the HTTP config without `rawBody`, so validation
  // rejects it. Unknown version: leave it enabled and let validation decide.
  // An existing value stays editable so it can be cleared.
  const rawBodySupported = runtimeAtLeast(schemaVersion, SCHEMA_0_0_62) !== false;

  return (
    <div className="space-y-3">
      <Field label="Method" required>
        <Select value={String(config.method || 'GET')}
          onChange={(e) => onChange((d: any) => { d.method = e.target.value; })}
          className="text-xs">
          <option value="GET">GET</option>
          <option value="POST">POST</option>
          <option value="PUT">PUT</option>
          <option value="DELETE">DELETE</option>
          <option value="PATCH">PATCH</option>
        </Select>
      </Field>
      <Field label="URL" required>
        <Input type="text" value={String(config.url || '')}
          onChange={(e) => onChange((d: any) => { d.url = e.target.value; })}
          placeholder="https://..."
          size="sm"
          inputClassName="font-mono text-xs" />
      </Field>
      <BodyJsonField value={config.body} onChange={onChange} />
      <Field label="Raw Body" hint={RAW_BODY_HINT}>
        <Textarea
          value={rawBody}
          onChange={(e) => onChange((d: { rawBody?: string }) => {
            d.rawBody = e.target.value === '' ? undefined : e.target.value;
          })}
          disabled={!rawBodySupported && rawBody === ''}
          placeholder="<request>...</request>"
          aria-label="Raw body"
          className="min-h-24 font-mono text-xs"
        />
        {!rawBodySupported && (
          <SchemaFeatureHint feature="Raw Body" schemaVersion={schemaVersion} minimum={SCHEMA_0_0_62} />
        )}
      </Field>
      <ContentTypeField value={config.contentType as string | undefined} onChange={onChange} />
      <Field
        label="Headers"
        hint={CALLER_HEADERS_HINT}>
        <KVEditor pairs={headerPairs}
          onChange={(pairs) => onChange((d: any) => {
            d.headers = pairs.length > 0
              ? Object.fromEntries(pairs.map((p) => [p.key, p.value]))
              : undefined;
          })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Timeout (seconds)">
          <Input type="number" value={Number(config.timeoutSeconds ?? 30)}
            onChange={(e) => {
              const n = Number(e.target.value);
              onChange((d: any) => { d.timeoutSeconds = Number.isFinite(n) ? n : undefined; });
            }}
            size="sm"
            inputClassName="text-xs" />
        </Field>
        <Field label="Validate SSL">
          <Select value={config.validateSsl === false ? 'false' : 'true'}
            onChange={(e) => onChange((d: any) => { d.validateSsl = e.target.value === 'true'; })}
            className="text-xs">
            <option value="true">Yes</option>
            <option value="false">No</option>
          </Select>
        </Field>
      </div>
      <AcceptedStatusCodesField
        value={config.acceptedStatusCodes as string[] | undefined}
        onChange={onChange}
      />
    </div>
  );
}
