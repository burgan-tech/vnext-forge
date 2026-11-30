import { TRANSITION_VIEW_DEFAULT_LOAD_DATA, type ViewBinding } from '@vnext-forge-studio/vnext-types';
import { ViewBindingsSection } from '../shared/ViewBindingsSection';

/** Runtime 0.0.107 (vnext#1319): the state function reports the declared `loadData` of the first entry. */
const TRANSITION_LOAD_DATA_HINT =
  'Unchecked opens the form empty; checked pre-fills it with the instance data (also the runtime default when not declared). With several view entries the runtime reports the first entry’s value, so keep it the same on every entry.';

export interface TransitionViewSectionProps {
  view: ViewBinding | null;
  views: ViewBinding[];
  onUpdateView: (view: ViewBinding | null) => void;
  onUpdateViews: (views: ViewBinding[]) => void;
  onBrowseView: (bindingIndex: number | null) => void;
  onCreateView: (bindingIndex: number | null) => void;
  onBrowseExtension: (bindingIndex: number | null) => void;
  canPickExisting: boolean;
  stateKey: string;
  transitionKey: string;
  transitionIndex: number;
}

export function TransitionViewSection({
  view,
  views,
  onUpdateView,
  onUpdateViews,
  onBrowseView,
  onCreateView,
  onBrowseExtension,
  canPickExisting,
  stateKey,
  transitionKey,
  transitionIndex,
}: TransitionViewSectionProps) {
  return (
    <ViewBindingsSection
      view={view}
      views={views}
      onUpdateView={onUpdateView}
      onUpdateViews={onUpdateViews}
      onBrowseView={onBrowseView}
      onCreateView={onCreateView}
      onBrowseExtension={onBrowseExtension}
      canPickExisting={canPickExisting}
      contextId={`${stateKey}-${transitionKey}-${transitionIndex}`}
      scriptFieldPrefix={`views`}
      stateKey={stateKey}
      listField="transitions"
      listIndex={transitionIndex}
      description="Assign a view to this transition. Use rule-based mode for conditional view selection."
      defaultLoadData={TRANSITION_VIEW_DEFAULT_LOAD_DATA}
      loadDataHint={TRANSITION_LOAD_DATA_HINT}
    />
  );
}
