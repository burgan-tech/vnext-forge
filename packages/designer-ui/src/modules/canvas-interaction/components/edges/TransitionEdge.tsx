import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  useReactFlow,
  useInternalNode,
  type EdgeProps,
} from '@xyflow/react';
import { memo, useCallback, useRef } from 'react';
import { ShieldCheck } from 'lucide-react';
import {
  useCanvasViewSettings,
  resolveEdgeStrokeWidth,
  resolveLabelFontPx,
  resolveSelfLoopBox,
  type EdgePathStyle,
  resolveEdgeHoverStrokeWidth,
} from '../../context/CanvasViewSettingsContext';
import { getFloatingEdgeParams } from '../../utils/floating-edge-utils';
import { pickMarkerEnd } from './SharedEdgeMarkers';
import { useCanvasMode } from '../../context/CanvasModeContext';

export interface Waypoint {
  x: number;
  y: number;
}

interface TransitionEdgeData {
  label?: string;
  transitionKey?: string;
  triggerType?: number;
  triggerKind?: number;
  /** Declared automatic transition priority (runtime 0.0.102). */
  priority?: number;
  isShared?: boolean;
  /**
   * Set on `availableIn` edges whose entry carries role grants. Those edges
   * have no label of their own, so the marker below is the only cue that the
   * transition is narrowed by role in that state.
   */
  roleScoped?: boolean;
  hasRule?: boolean;
  pathOrder?: number[];
  pathOnly?: boolean;
  isSelfLoop?: boolean;
  isSelfKeyword?: boolean;
  waypoints?: Waypoint[];
  [key: string]: unknown;
}

function getEdgeColor(triggerType: number, triggerKind: number, isShared: boolean): string {
  if (isShared) return 'var(--color-final-terminated)';
  switch (triggerType) {
    case 0: return 'var(--color-trigger-manual)';
    case 1:
      if (triggerKind === 10) return 'var(--color-muted-border)';
      return 'var(--color-trigger-auto)';
    case 2: return 'var(--color-trigger-scheduled)';
    case 3: return 'var(--color-trigger-event)';
    default: return 'var(--color-final-terminated)';
  }
}

function getEdgeDash(triggerType: number, triggerKind: number, isShared: boolean, isWorkflowLevel?: boolean): string | undefined {
  if (isWorkflowLevel) return '5 3';
  if (isShared) return '6 4';
  if (triggerType === 1 && triggerKind === 10) return '4 4';
  if (triggerType === 2) return '3 4';
  return undefined;
}

function getTriggerBadge(triggerType: number, triggerKind: number): { label: string; color: string } {
  if (triggerKind === 10) return { label: 'default', color: 'text-muted-foreground' };
  switch (triggerType) {
    case 0: return { label: '', color: '' };
    case 1: return { label: 'auto', color: 'text-trigger-auto' };
    case 2: return { label: 'cron', color: 'text-trigger-scheduled' };
    case 3: return { label: 'event', color: 'text-trigger-event' };
    default: return { label: '', color: '' };
  }
}

function computeEdgePath(
  style: EdgePathStyle,
  params: {
    sourceX: number;
    sourceY: number;
    sourcePosition: EdgeProps['sourcePosition'];
    targetX: number;
    targetY: number;
    targetPosition: EdgeProps['targetPosition'];
  },
): [string, number, number] {
  switch (style) {
    case 'smoothstep': {
      const [path, labelX, labelY] = getSmoothStepPath({
        ...params,
        borderRadius: 8,
      });
      return [path, labelX, labelY];
    }
    case 'straight': {
      const [path, labelX, labelY] = getStraightPath({
        sourceX: params.sourceX,
        sourceY: params.sourceY,
        targetX: params.targetX,
        targetY: params.targetY,
      });
      return [path, labelX, labelY];
    }
    case 'bezier':
    default: {
      const [path, labelX, labelY] = getBezierPath(params);
      return [path, labelX, labelY];
    }
  }
}

/**
 * Build an SVG path through waypoints using quadratic bezier segments
 * for smooth curves through each point.
 */
function buildWaypointPath(
  sx: number, sy: number,
  tx: number, ty: number,
  waypoints: Waypoint[],
): { path: string; labelX: number; labelY: number } {
  if (waypoints.length === 0) {
    return { path: `M ${sx} ${sy} L ${tx} ${ty}`, labelX: (sx + tx) / 2, labelY: (sy + ty) / 2 };
  }

  const points: Array<{ x: number; y: number }> = [
    { x: sx, y: sy },
    ...waypoints,
    { x: tx, y: ty },
  ];

  let path = `M ${points[0].x} ${points[0].y}`;

  if (points.length === 2) {
    path += ` L ${points[1].x} ${points[1].y}`;
  } else if (points.length === 3) {
    path += ` Q ${points[1].x} ${points[1].y} ${points[2].x} ${points[2].y}`;
  } else {
    // For 4+ points, use smooth cubic segments through control points
    for (let i = 1; i < points.length - 1; i++) {
      const prev = points[i - 1];
      const curr = points[i];
      const next = points[i + 1];
      const midX1 = (prev.x + curr.x) / 2;
      const midY1 = (prev.y + curr.y) / 2;
      const midX2 = (curr.x + next.x) / 2;
      const midY2 = (curr.y + next.y) / 2;

      if (i === 1) {
        path += ` L ${midX1} ${midY1}`;
      }
      path += ` Q ${curr.x} ${curr.y} ${midX2} ${midY2}`;
    }
    path += ` L ${points[points.length - 1].x} ${points[points.length - 1].y}`;
  }

  const midIdx = Math.floor(points.length / 2);
  const labelX = points[midIdx].x;
  const labelY = points[midIdx].y;

  return { path, labelX, labelY };
}

export const TransitionEdge = memo(function TransitionEdge(props: EdgeProps) {
  const {
    id,
    source,
    target,
    sourceX: propSourceX,
    sourceY: propSourceY,
    targetX: propTargetX,
    targetY: propTargetY,
    sourcePosition: propSourcePosition,
    targetPosition: propTargetPosition,
    selected,
    data,
  } = props;

  const d = (data || {}) as TransitionEdgeData;
  const triggerType = d.triggerType ?? 0;
  const triggerKind = d.triggerKind ?? 0;
  const isShared = d.isShared ?? false;
  const isWorkflowLevel = (d.isWorkflowLevel as boolean) ?? false;
  const isSelfLoop = d.isSelfLoop ?? false;
  const waypoints: Waypoint[] = d.waypoints ?? [];
  const isSpotlight = Boolean(d.spotlight);
  const { isEditable } = useCanvasMode();
  const executionStatus = (d as Record<string, unknown>).executionStatus as
    | 'traversed' | 'untaken' | undefined;

  const { settings } = useCanvasViewSettings();
  const { setEdges } = useReactFlow();
  const dragRef = useRef<{ idx: number; startX: number; startY: number; origWp: Waypoint } | null>(null);

  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);

  // Floating edge: compute border intersection points instead of fixed handle positions
  let sourceX = propSourceX;
  let sourceY = propSourceY;
  let targetX = propTargetX;
  let targetY = propTargetY;
  let sourcePosition = propSourcePosition;
  let targetPosition = propTargetPosition;

  if (!isSelfLoop && sourceNode && targetNode && source !== target) {
    const params = getFloatingEdgeParams(sourceNode, targetNode);
    sourceX = params.sx;
    sourceY = params.sy;
    targetX = params.tx;
    targetY = params.ty;
    sourcePosition = params.sourcePos;
    targetPosition = params.targetPos;
  }

  const hasWaypoints = waypoints.length > 0;

  let edgePath: string;
  let labelX: number;
  let labelY: number;

  if (isSelfLoop) {
    // Self-loop dimensions — size step comes from Canvas Options
    // (`selfLoopSize` setting). The cubic-bezier control points
    // keep the arc round and symmetric top-to-bottom regardless
    // of W/H choice.
    const { w: loopW, h: loopH } = resolveSelfLoopBox(settings.selfLoopSize);
    edgePath = [
      `M ${propSourceX} ${propSourceY - 12}`,
      `C ${propSourceX + loopW * 0.6} ${propSourceY - loopH - 25},`,
      `  ${propSourceX + loopW + 12} ${propSourceY - loopH + 5},`,
      `  ${propSourceX + loopW} ${propSourceY}`,
      `C ${propSourceX + loopW + 12} ${propSourceY + loopH - 5},`,
      `  ${propSourceX + loopW * 0.6} ${propSourceY + loopH + 25},`,
      `  ${propSourceX} ${propSourceY + 12}`,
    ].join(' ');
    // Label pinned to the top of the arc (above the source-row Y).
    // The previous "+16px to the right of the loop" placement
    // collided with any node positioned horizontally next to the
    // source state. Top-of-arc is the safest collision-free spot
    // because the canvas is denser horizontally than vertically.
    labelX = propSourceX + loopW * 0.6;
    labelY = propSourceY - loopH - 8;
  } else if (hasWaypoints) {
    const result = buildWaypointPath(sourceX, sourceY, targetX, targetY, waypoints);
    edgePath = result.path;
    labelX = result.labelX;
    labelY = result.labelY;
  } else {
    // Parallel-edge fan-out + outbound staggering. Two cases:
    //
    //   (a) Multiple edges between the SAME source-target pair —
    //       tagged with `parallelIndex`/`parallelCount`. We bend
    //       each lane perpendicular to the straight line so the
    //       ribbons sit side-by-side. Label position rides the
    //       midpoint with the same perpendicular offset.
    //
    //   (b) Multiple edges from the SAME source to DIFFERENT
    //       targets — tagged with `outboundIndex`/`outboundCount`
    //       by Conversion.ts. The paths themselves are independent
    //       (each routed to its own target via React Flow's
    //       smoothstep/bezier helper), but their midpoints can
    //       cluster when the targets sit in similar directions.
    //       We stagger the label along the path's source→target
    //       chord at `t = (i+1)/(N+1)` so each label sits at a
    //       distinct distance from the source instead of piling
    //       up at the geometric midpoint.
    const data = (props.data ?? {}) as {
      parallelIndex?: number;
      parallelCount?: number;
      outboundIndex?: number;
      outboundCount?: number;
    };
    const parallelCount = typeof data.parallelCount === 'number' ? data.parallelCount : 1;
    const parallelIndex = typeof data.parallelIndex === 'number' ? data.parallelIndex : 0;

    if (parallelCount > 1 && !hasWaypoints) {
      // Quadratic bezier with a single perpendicular-offset control
      // point. Spacing between lanes is fixed (28 px) which reads well
      // for the 1.75 px / 2 px stroke widths we use.
      const dx = targetX - sourceX;
      const dy = targetY - sourceY;
      const length = Math.hypot(dx, dy) || 1;
      // Perpendicular unit normal (rotated 90° from the source→target vector).
      const nx = -dy / length;
      const ny = dx / length;
      const spacing = 28;
      const offset = (parallelIndex - (parallelCount - 1) / 2) * spacing;
      const midX = (sourceX + targetX) / 2 + nx * offset;
      const midY = (sourceY + targetY) / 2 + ny * offset;
      edgePath = `M ${sourceX} ${sourceY} Q ${midX} ${midY} ${targetX} ${targetY}`;
      labelX = midX;
      labelY = midY;
    } else {
      [edgePath, labelX, labelY] = computeEdgePath(settings.edgePathStyle, {
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
      });

      // Outbound staggering — shift the label away from the geometric
      // midpoint along the source→target chord when this source has
      // multiple outgoing edges, so labels from the same source spread
      // out instead of overlapping. Path geometry stays untouched;
      // only the label anchor moves. We blend toward the chord at t
      // rather than snapping fully because the actual curve dips
      // away from a straight chord on smoothstep/bezier paths.
      const outboundCount =
        typeof data.outboundCount === 'number' ? data.outboundCount : 1;
      const outboundIndex =
        typeof data.outboundIndex === 'number' ? data.outboundIndex : 0;
      if (outboundCount > 1) {
        const t = (outboundIndex + 1) / (outboundCount + 1);
        const chordX = sourceX + (targetX - sourceX) * t;
        const chordY = sourceY + (targetY - sourceY) * t;
        // 70% chord anchor, 30% original midpoint — keeps the label
        // visually near the curve while still pulling it out of the
        // overlap zone.
        labelX = chordX * 0.7 + labelX * 0.3;
        labelY = chordY * 0.7 + labelY * 0.3;
      }
    }
  }

  const color = getEdgeColor(triggerType, triggerKind, isShared);
  const dash = getEdgeDash(triggerType, triggerKind, isShared, isWorkflowLevel);
  const badge = getTriggerBadge(triggerType, triggerKind);

  // Double-click on edge path to add a waypoint at that position
  const handleEdgeDoubleClick = useCallback(
    (e: React.MouseEvent<SVGPathElement>) => {
      if (!isEditable) return;
      e.stopPropagation();
      const svg = (e.target as SVGElement).closest('svg');
      if (!svg) return;

      const point = svg.createSVGPoint();
      point.x = e.clientX;
      point.y = e.clientY;
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const svgPoint = point.matrixTransform(ctm.inverse());

      const newWaypoint: Waypoint = {
        x: Math.round(svgPoint.x),
        y: Math.round(svgPoint.y),
      };

      // Insert waypoint in the correct order (closest segment)
      const newWaypoints = [...waypoints];
      if (newWaypoints.length === 0) {
        newWaypoints.push(newWaypoint);
      } else {
        const allPoints = [
          { x: sourceX, y: sourceY },
          ...newWaypoints,
          { x: targetX, y: targetY },
        ];
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < allPoints.length - 1; i++) {
          const midX = (allPoints[i].x + allPoints[i + 1].x) / 2;
          const midY = (allPoints[i].y + allPoints[i + 1].y) / 2;
          const dist = Math.hypot(svgPoint.x - midX, svgPoint.y - midY);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }
        newWaypoints.splice(bestIdx, 0, newWaypoint);
      }

      setEdges((edges) =>
        edges.map((edge) =>
          edge.id === id
            ? { ...edge, data: { ...edge.data, waypoints: newWaypoints } }
            : edge,
        ),
      );
    },
    [id, waypoints, sourceX, sourceY, targetX, targetY, setEdges, isEditable],
  );

  // Drag a waypoint to reposition it
  const handleWaypointPointerDown = useCallback(
    (e: React.PointerEvent, idx: number) => {
      if (!isEditable) return;
      e.stopPropagation();
      e.preventDefault();
      const target = e.currentTarget as HTMLElement;
      target.setPointerCapture(e.pointerId);
      dragRef.current = {
        idx,
        startX: e.clientX,
        startY: e.clientY,
        origWp: { ...waypoints[idx] },
      };
    },
    [waypoints, isEditable],
  );

  const handleWaypointPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!dragRef.current) return;
      e.stopPropagation();

      const svg = document.querySelector('.react-flow__edges')?.closest('svg');
      if (!svg) return;

      const startPt = (svg as SVGSVGElement).createSVGPoint();
      startPt.x = dragRef.current.startX;
      startPt.y = dragRef.current.startY;
      const ctm = (svg as SVGSVGElement).getScreenCTM();
      if (!ctm) return;
      const startSvg = startPt.matrixTransform(ctm.inverse());

      const curPt = (svg as SVGSVGElement).createSVGPoint();
      curPt.x = e.clientX;
      curPt.y = e.clientY;
      const curSvg = curPt.matrixTransform(ctm.inverse());

      const dx = curSvg.x - startSvg.x;
      const dy = curSvg.y - startSvg.y;

      const newWaypoints = [...waypoints];
      newWaypoints[dragRef.current.idx] = {
        x: Math.round(dragRef.current.origWp.x + dx),
        y: Math.round(dragRef.current.origWp.y + dy),
      };

      setEdges((edges) =>
        edges.map((edge) =>
          edge.id === id
            ? { ...edge, data: { ...edge.data, waypoints: newWaypoints } }
            : edge,
        ),
      );
    },
    [id, waypoints, setEdges],
  );

  const handleWaypointPointerUp = useCallback(
    (e: React.PointerEvent) => {
      if (!dragRef.current) return;
      e.stopPropagation();
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      dragRef.current = null;
    },
    [],
  );

  // Double-click on a waypoint to remove it
  const handleWaypointDoubleClick = useCallback(
    (e: React.MouseEvent, idx: number) => {
      e.stopPropagation();
      const newWaypoints = waypoints.filter((_, i) => i !== idx);
      setEdges((edges) =>
        edges.map((edge) =>
          edge.id === id
            ? { ...edge, data: { ...edge.data, waypoints: newWaypoints.length > 0 ? newWaypoints : undefined } }
            : edge,
        ),
      );
    },
    [id, waypoints, setEdges],
  );

  // Shared marker pool — picks one of the document-global markers
  // declared by `<SharedEdgeMarkers>` in FlowCanvas. Avoids generating
  // one marker `<defs>` per edge (potential perf hit on large graphs).
  const markerEnd = pickMarkerEnd({ triggerType, triggerKind, isShared });

  // Stroke width comes from the `edgeStroke` setting; selected edges
  // grow by ~40% on top of whatever the base is. This keeps the
  // selection cue proportional whether the user picked Thin / Normal
  // / Thick.
  const baseStroke = resolveEdgeStrokeWidth(settings.edgeStroke);
  const strokeWidth = selected ? baseStroke * 1.4 : baseStroke;

  // Animated dashes — when on, we ADD a dashed stroke-dasharray to
  // non-manual triggers so the auto/scheduled/event edges visibly
  // "flow" toward their target. The existing static dash patterns
  // (for shared / scheduled) are preserved when animation is off.
  const animated = settings.animatedEdges && triggerType !== 0 && !isShared;

  // `vector-effect: non-scaling-stroke` keeps the line at a fixed
  // pixel thickness regardless of viewport zoom. Without it, at low
  // zoom (e.g. 30%) a 2px stroke renders as 0.6px and disappears.
  const vectorEffect: 'non-scaling-stroke' | undefined = settings.nonScalingStrokes
    ? 'non-scaling-stroke'
    : undefined;

  const pathOrder = Array.isArray(d.pathOrder) ? (d.pathOrder as number[]) : [];
  const pathOnly = d.pathOnly === true;
  // Execution overlay — adjust opacity/stroke width based on traversal status.
  const executionOpacity =
    executionStatus === 'untaken' ? (pathOnly ? 0.08 : 0.3) :
    1;
  const executionStrokeWidth =
    executionStatus === 'traversed' ? Math.max(strokeWidth, 2.5) :
    strokeWidth;

  // Hover emphasis lives in CSS (`.react-flow__edge:hover .react-flow__edge-path`
  // in canvas-overrides.css) because xyflow owns the pointer events on the
  // edge group. The target width is computed here so it stays proportional to
  // the user's stroke setting and travels as a custom property the CSS reads.
  const hoverStrokeWidth = resolveEdgeHoverStrokeWidth(executionStrokeWidth);

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: color,
          strokeWidth: executionStrokeWidth,
          opacity: executionOpacity,
          strokeDasharray: animated ? '6 4' : dash,
          transition: 'stroke 0.15s ease, stroke-width 0.15s ease, filter 0.15s ease',
          vectorEffect,
          animation: animated ? 'vf-edge-dash-flow 0.8s linear infinite' : undefined,
          ['--vf-edge-hover-w' as string]: hoverStrokeWidth,
        } as React.CSSProperties}
        markerEnd={markerEnd}
      />
      {isSpotlight && (
        <path
          d={edgePath}
          fill="none"
          stroke="var(--color-action)"
          strokeLinecap="round"
          className="animate-spotlight-edge-pulse"
        />
      )}
      {/*
       * Wider invisible path = click / double-click hit-area. We don't
       * set a custom cursor — React Flow's native default kicks in
       * (browser SVG default = arrow), matching the official
       * `delete-edge-on-drop` example. The endpoint dots have their
       * own `grab` cursor; that's the only spot where the cursor
       * changes, signalling "this is the draggable part".
       */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={20}
        onDoubleClick={handleEdgeDoubleClick}
      />


      {/* Waypoint control points — rendered only when edge is selected or has waypoints */}
      {hasWaypoints && (
        <EdgeLabelRenderer>
          {waypoints.map((wp, idx) => (
            <div
              key={idx}
              style={{
                position: 'absolute',
                transform: `translate(-50%, -50%) translate(${wp.x}px, ${wp.y}px)`,
                pointerEvents: 'all',
              }}
              className="nodrag nopan"
            >
              <div
                onPointerDown={(e) => handleWaypointPointerDown(e, idx)}
                onPointerMove={handleWaypointPointerMove}
                onPointerUp={handleWaypointPointerUp}
                onDoubleClick={(e) => handleWaypointDoubleClick(e, idx)}
                className={`size-3 rounded-full cursor-grab active:cursor-grabbing transition-all duration-150 ${
                  selected
                    ? 'bg-primary-border-hover border border-primary-border-hover shadow-sm scale-125'
                    : 'bg-muted-border border border-muted-border-hover shadow-sm hover:bg-primary-border-hover hover:scale-125'
                }`}
                title="Drag to move, double-click to remove"
              />
            </div>
          ))}
        </EdgeLabelRenderer>
      )}

      {d.label && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              // The label sits at (labelX, labelY) and self-centers
              // via translate(-50%, -50%). When `counterScaleLabels`
              // is on the panel, we append a `scale(var(--rf-counter-scale))`
              // that cancels the React Flow viewport's zoom so the
              // pill keeps a fixed on-screen size. The CSS variable
              // is updated by FlowCanvas's zoom watcher.
              transform: settings.counterScaleLabels
                ? `translate(-50%, -50%) translate(${labelX}px, ${labelY}px) scale(var(--rf-counter-scale, 1))`
                : `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'all',
              fontSize: `${resolveLabelFontPx(settings.labelSize)}px`,
            }}
            // Edge labels sit on top of edge strokes that frequently
            // cross each other, so the pill needs strong separation
            // from whatever's underneath: opaque bg, canvas-colored
            // halo ring, permanent shadow.
            className={`group/label vf-edge-label max-w-[200px] px-2.5 py-1 rounded-lg font-medium bg-surface ring-2 ring-[var(--color-background)] border shadow-sm backdrop-blur-sm transition-all duration-150 ${
              selected
                ? 'border-primary-border-hover shadow-md text-foreground'
                : 'border-border text-muted-foreground hover:border-muted-border-hover hover:shadow'
            }`}
            title={d.label}
          >
            <span className="leading-none truncate block">{d.label}</span>
            {badge.label && (
              <span className={`ml-1 text-[8px] font-semibold uppercase ${badge.color} shrink-0`}>
                {badge.label}
              </span>
            )}
            {typeof d.priority === 'number' && (
              <span
                className="ml-1 shrink-0 rounded-full border border-border px-1 text-[8px] font-semibold tabular-nums text-trigger-auto"
                title={`Priority ${d.priority}: lower values are evaluated first`}
              >
                P{d.priority}
              </span>
            )}
            {!isEditable && d.hasRule && (
              <span className="ml-1 text-[8px] font-semibold uppercase text-muted-foreground shrink-0" title="Guarded by a rule">
                rule
              </span>
            )}
            {pathOrder.length > 0 && (
              <span
                className="bg-action text-action-foreground ml-1 shrink-0 rounded-full px-1.5 text-[9px] font-semibold tabular-nums"
                title={`Step ${pathOrder.join(', ')} of the path`}
              >
                {pathOrder.join(' · ')}
              </span>
            )}
            {/* Full label tooltip on hover */}
            <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover/label:block z-50">
              <div className="px-2.5 py-1.5 rounded-md border border-primary-border bg-primary text-primary-foreground text-[10px] font-medium shadow-md whitespace-nowrap max-w-[400px]">
                <span className="block truncate">{d.label}</span>
                {d.transitionKey && d.transitionKey !== d.label && (
                  <span className="block text-[9px] opacity-75 font-mono mt-0.5">{d.transitionKey}</span>
                )}
              </div>
            </div>
          </div>
        </EdgeLabelRenderer>
      )}

      {!d.label && d.roleScoped === true && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: settings.counterScaleLabels
                ? `translate(-50%, -50%) translate(${labelX}px, ${labelY}px) scale(var(--rf-counter-scale, 1))`
                : `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'all',
            }}
            className="rounded-md bg-surface ring-2 ring-[var(--color-background)] border border-border p-0.5 text-muted-foreground shadow-sm"
            title="Available in this state for specific roles only">
            <ShieldCheck size={10} aria-hidden />
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});
