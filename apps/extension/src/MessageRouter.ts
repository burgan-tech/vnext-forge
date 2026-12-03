import * as path from 'node:path';

import * as vscode from 'vscode';

import { ERROR_CODES, VnextForgeError, type ApiResponse } from '@vnext-forge-studio/app-contracts';
import {
  dispatchMethod,
  type LoggerAdapter,
  type MethodRegistry,
  type ServiceRegistry,
} from '@vnext-forge-studio/services-core';
import type { LspBridge } from '@vnext-forge-studio/lsp-core';

import { handleHostBytesFrame, isHostBytesFrame } from './host-file-frames.js';
import { publishWorkflowFile } from './lib/publishWorkflowFile.js';
import { createWebviewLspTransport, type WebviewLspTransport } from './panels/lsp-transport.js';
import type { ForgeTerminalManager } from './tools/forge-terminal.js';
import type { WfCliInfo, WfCliProbe } from './tools/wf-cli-probe.js';
import type { VnextWorkspaceDetector } from './workspace-detector.js';

// ── Message protocol ──────────────────────────────────────────────────────────

/** Webview → Extension Host (API call) */
export interface WebviewApiRequest {
  requestId: string;
  type: 'api';
  method: string;
  params: unknown;
}

/** Extension Host → Webview (API response) */
export interface WebviewApiResponse {
  requestId: string;
  result: ApiResponse<unknown>;
}

/** Webview ↔ Extension Host LSP tunnel frame. */
interface WebviewLspFrame {
  type: 'lsp';
  event: 'connect' | 'message' | 'disconnect';
  sessionId: string;
  data?: string;
}

/** Webview → Extension Host: surface a native VS Code notification. */
interface WebviewNotifyFrame {
  type: 'host:notify';
  kind: 'info' | 'success' | 'warning' | 'error';
  message: string;
  actionLabel?: string;
  actionId?: string;
}

/** Extension Host → Webview: action button on a `host:notify` was pressed. */
interface WebviewNotifyActionReply {
  type: 'host:notify:action';
  actionId: string;
}

/** Webview → Extension Host: tunnel a designer-ui logger entry. */
interface WebviewLogFrame {
  type: 'host:log';
  level: 'debug' | 'info' | 'warn' | 'error';
  scope: string;
  message: string;
  payload?: unknown;
  timestamp: string;
}

/** Webview → Extension Host: open a workspace file in the built-in text editor (e.g. .csx from task script panel). */
interface WebviewOpenWorkspaceFileFrame {
  type: 'host:open-workspace-file';
  absolutePath: string;
}

/** Webview → Extension Host: open a workflow/component file in the layout designer (not raw JSON). */
interface WebviewOpenDesignerFrame {
  type: 'host:open-designer';
  absolutePath: string;
}

/** Webview → Extension Host: push validation diagnostics for the Problems panel. */
interface WebviewDiagnosticsFrame {
  type: 'host:diagnostics';
  diagnostics: {
    filePath: string;
    severity: 'error' | 'warning' | 'info';
    message: string;
    source: string;
    range?: { startLine: number; startCol: number; endLine: number; endCol: number };
  }[];
}

/** Webview → Extension Host: push workspace/runtime status for the Status Bar. */
interface WebviewStatusFrame {
  type: 'host:status';
  status: {
    runtimeConnected: boolean;
    runtimeLabel: string;
    validationErrorCount: number;
    validationWarningCount: number;
  };
}

/** Webview → Extension Host: save and deploy a component file via `wf update -f`. */
interface WebviewPublishFrame {
  type: 'host:publish';
  filePath: string;
}

/** Webview → Extension Host: save generated content to disk via a native save dialog. */
interface WebviewSaveFileFrame {
  type: 'host:save-file';
  fileName: string;
  content: string;
}

// ── Router ────────────────────────────────────────────────────────────────────

export interface MessageRouterDeps {
  registry: MethodRegistry;
  services: ServiceRegistry;
  lspBridge: LspBridge;
  logger: LoggerAdapter;
  /**
   * VS Code OutputChannel used to surface webview logs (every `host:log`
   * frame the webview sends through `createVsCodeLogSink`). Created and
   * disposed by extension activation; the router only writes to it.
   */
  webviewLogChannel: vscode.OutputChannel;
  /** Native Problems panel collection for workflow/workspace diagnostics. */
  diagnosticCollection: vscode.DiagnosticCollection;
  /** Native Status Bar item showing runtime and validation summary. */
  statusBarItem: vscode.StatusBarItem;
  /** Shared terminal pool for running CLI commands from webview requests. */
  terminal?: ForgeTerminalManager;
  /** Owning-root / solution resolution for `host:publish` (multi-domain `--domain`). */
  detector?: VnextWorkspaceDetector;
  /** Installed Workflow CLI facts (`--domain` support) for `host:publish`. */
  wfCli?: WfCliProbe;
  /** Invoked when publish had to use the legacy `wf domain use … &&` form. */
  onLegacyWfCli?: (info: WfCliInfo) => void;
}

/**
 * Thin router that bridges a VS Code webview to:
 *   1) the shared `services-core` `methodRegistry` (API calls), and
 *   2) the shared `lsp-core` bridge (LSP over `postMessage`).
 *
 * All business logic lives in the shared packages; this class only owns the
 * VS Code-specific `postMessage` plumbing and transport lifetime.
 */
export class MessageRouter {
  private readonly activeLspTransports = new Map<string, WebviewLspTransport>();
  /** Her LSP `sessionId` hangi webview paneline ait — panel kapanınca yalnızca o oturumlar kapanır. */
  private readonly lspSessionOwner = new Map<string, vscode.WebviewPanel>();

  constructor(private readonly deps: MessageRouterDeps) {}

  /** Attach the router to a webview panel. Returns a disposable. */
  attach(panel: vscode.WebviewPanel): vscode.Disposable {
    const messageDisposable = panel.webview.onDidReceiveMessage((raw: unknown) => {
      void this.handleIncoming(panel, raw);
    });

    const disposeDisposable = panel.onDidDispose(() => {
      this.tearDownLspSessionsForPanel(panel);
    });

    return vscode.Disposable.from(messageDisposable, disposeDisposable);
  }

  // ── API dispatch ──────────────────────────────────────────────────────────

  private async handleIncoming(panel: vscode.WebviewPanel, raw: unknown): Promise<void> {
    if (isApiRequest(raw)) {
      const response: WebviewApiResponse = {
        requestId: raw.requestId,
        result: await this.dispatchApi(raw.method, raw.params, raw.requestId),
      };
      void panel.webview.postMessage(response);
      return;
    }

    if (isLspFrame(raw)) {
      this.handleLspFrame(panel, raw);
      return;
    }

    if (isOpenWorkspaceFileFrame(raw)) {
      void this.handleOpenWorkspaceFile(raw);
      return;
    }

    if (isOpenDesignerFrame(raw)) {
      void this.handleOpenDesigner(raw);
      return;
    }

    if (isNotifyFrame(raw)) {
      void this.handleNotifyFrame(panel, raw);
      return;
    }

    if (isDiagnosticsFrame(raw)) {
      this.handleDiagnosticsFrame(raw);
      return;
    }

    if (isStatusFrame(raw)) {
      this.handleStatusFrame(raw);
      return;
    }

    if (isPublishFrame(raw)) {
      void this.handlePublishFrame(raw);
      return;
    }

    if (isSaveFileFrame(raw)) {
      void this.handleSaveFile(raw);
      return;
    }

    if (isHostBytesFrame(raw)) {
      void handleHostBytesFrame(raw, this.deps.logger);
      return;
    }

    if (isLogFrame(raw)) {
      this.handleLogFrame(raw);
      return;
    }
  }

  private async handleOpenWorkspaceFile(frame: WebviewOpenWorkspaceFileFrame): Promise<void> {
    const rawPath = frame.absolutePath?.trim();
    if (!rawPath) return;

    let normalized: string;
    try {
      normalized = path.normalize(rawPath);
    } catch {
      return;
    }

    const uri = vscode.Uri.file(normalized);
    const workspaceOk =
      vscode.workspace.workspaceFolders?.some((folder) => {
        const root = path.normalize(folder.uri.fsPath);
        const candidate = path.normalize(normalized);
        const rel = path.relative(root, candidate);
        return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
      }) ?? false;

    if (!workspaceOk) {
      this.deps.logger.warn(
        { path: normalized } as Record<string, unknown>,
        'host:open-workspace-file rejected: path outside workspace',
      );
      void vscode.window.showWarningMessage(
        `Cannot open file: path is outside the workspace.`,
      );
      return;
    }

    try {
      await vscode.workspace.fs.stat(uri);
    } catch {
      this.deps.logger.warn(
        { path: normalized } as Record<string, unknown>,
        'host:open-workspace-file: file does not exist on disk',
      );
      void vscode.window.showWarningMessage(
        `Script file not found: ${path.basename(normalized)}. Save the workflow first to persist the script to disk.`,
      );
      return;
    }

    // Open beside the webview that asked for it (designer / monitor) so the
    // canvas stays visible next to the script instead of being covered by a
    // new tab in the same editor group (#50).
    const viewColumn = vscode.ViewColumn.Beside;
    try {
      const document = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(document, { preview: false, viewColumn });
    } catch {
      try {
        await vscode.commands.executeCommand('vscode.open', uri, { preview: false, viewColumn });
      } catch (error) {
        this.deps.logger.warn(
          { path: normalized, err: (error as Error).message } as Record<string, unknown>,
          'host:open-workspace-file failed',
        );
        void vscode.window.showErrorMessage(
          `Could not open file: ${path.basename(normalized)}`,
        );
      }
    }
  }

  private async handleOpenDesigner(frame: WebviewOpenDesignerFrame): Promise<void> {
    const rawPath = frame.absolutePath?.trim();
    if (!rawPath) return;

    let normalized: string;
    try {
      normalized = path.normalize(rawPath);
    } catch {
      return;
    }

    const uri = vscode.Uri.file(normalized);
    try {
      await vscode.commands.executeCommand('vnextForge.openDesigner', uri);
    } catch (error) {
      this.deps.logger.warn(
        { path: normalized, err: (error as Error).message } as Record<string, unknown>,
        'host:open-designer failed',
      );
    }
  }

  // ── Webview log tunnel ────────────────────────────────────────────────────

  private handleLogFrame(frame: WebviewLogFrame): void {
    const level = frame.level.toUpperCase();
    const head = `[${frame.timestamp}] [${level}] [${frame.scope}] ${frame.message}`;

    if (frame.payload === undefined) {
      this.deps.webviewLogChannel.appendLine(head);
      return;
    }

    let payloadText: string;
    try {
      payloadText = JSON.stringify(frame.payload);
    } catch {
      payloadText = String(frame.payload);
    }
    this.deps.webviewLogChannel.appendLine(`${head} ${payloadText}`);
  }

  // ── Diagnostics & Status ──────────────────────────────────────────────────

  private handleDiagnosticsFrame(frame: WebviewDiagnosticsFrame): void {
    const collection = this.deps.diagnosticCollection;
    collection.clear();

    const byUri = new Map<string, vscode.Diagnostic[]>();
    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

    for (const item of frame.diagnostics) {
      if (!item.filePath) continue;

      const absPath = workspaceRoot
        ? path.resolve(workspaceRoot, item.filePath)
        : item.filePath;

      const rel = workspaceRoot ? path.relative(workspaceRoot, absPath) : absPath;
      if (rel.startsWith('..') || path.isAbsolute(rel)) continue;

      const uri = vscode.Uri.file(absPath);
      const key = uri.toString();

      const range = item.range
        ? new vscode.Range(
            item.range.startLine,
            item.range.startCol,
            item.range.endLine,
            item.range.endCol,
          )
        : new vscode.Range(0, 0, 0, 0);

      const severity =
        item.severity === 'error'
          ? vscode.DiagnosticSeverity.Error
          : item.severity === 'warning'
            ? vscode.DiagnosticSeverity.Warning
            : vscode.DiagnosticSeverity.Information;

      const diagnostic = new vscode.Diagnostic(range, item.message, severity);
      diagnostic.source = item.source;

      const existing = byUri.get(key) ?? [];
      existing.push(diagnostic);
      byUri.set(key, existing);
    }

    for (const [key, diagnostics] of byUri) {
      collection.set(vscode.Uri.parse(key), diagnostics);
    }
  }

  private handleStatusFrame(frame: WebviewStatusFrame): void {
    const { status } = frame;
    const item = this.deps.statusBarItem;

    const errors = status.validationErrorCount;
    const warnings = status.validationWarningCount;

    let text: string;
    if (errors > 0) {
      text = `$(error) ${errors} ${errors === 1 ? 'error' : 'errors'}`;
      if (warnings > 0) {
        text += `, $(warning) ${warnings}`;
      }
    } else if (warnings > 0) {
      text = `$(warning) ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`;
    } else {
      text = '$(check) vnext-forge-studio';
    }

    if (status.runtimeConnected) {
      text += '  $(plug) Connected';
    }

    item.text = text;
    item.tooltip = `vnext-forge-studio: ${status.runtimeLabel} | ${errors} errors, ${warnings} warnings`;
    item.command = 'workbench.actions.view.problems';
    item.show();
  }

  // ── Publish ──────────────────────────────────────────────────────────────

  private async handlePublishFrame(frame: WebviewPublishFrame): Promise<void> {
    const { terminal, detector, wfCli } = this.deps;
    if (!terminal || !detector || !wfCli) {
      this.deps.logger.warn({}, 'host:publish received but publish dependencies are not configured');
      return;
    }

    // Delegate to the shared helper so the Explorer "Forge: Publish"
    // command uses the same owning-root validation + terminal command shape.
    const result = await publishWorkflowFile({
      filePath: frame.filePath ?? '',
      terminal,
      detector,
      wfCli,
      onLegacyCli: this.deps.onLegacyWfCli,
      logger: this.deps.logger,
    });
    if (!result.ok) {
      void vscode.window.showErrorMessage(`Forge Publish failed: ${result.reason ?? 'Unknown error'}`);
    }
  }

  // ── Save generated file (native dialog) ────────────────────────────────────

  private async handleSaveFile(frame: WebviewSaveFileFrame): Promise<void> {
    // Defend the suggested name to a bare basename; the user still picks the
    // final location via the dialog so traversal is not a concern.
    const safeName = path.basename(frame.fileName || 'download.json');
    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const defaultUri = vscode.Uri.file(
      workspaceRoot ? path.join(workspaceRoot, safeName) : safeName,
    );

    let target: vscode.Uri | undefined;
    try {
      target = await vscode.window.showSaveDialog({
        defaultUri,
        filters: { JSON: ['json'], 'All Files': ['*'] },
      });
    } catch (error) {
      this.deps.logger.error(
        { err: error } as Record<string, unknown>,
        'host:save-file dialog failed',
      );
      return;
    }
    if (!target) return; // user cancelled

    try {
      await vscode.workspace.fs.writeFile(target, Buffer.from(frame.content ?? '', 'utf-8'));
      void vscode.window.showInformationMessage(`Saved ${path.basename(target.fsPath)}`);
    } catch (error) {
      this.deps.logger.error(
        { err: error, path: target.fsPath } as Record<string, unknown>,
        'host:save-file write failed',
      );
      void vscode.window.showErrorMessage(`Could not save ${path.basename(target.fsPath)}`);
    }
  }

  // ── Notifications ─────────────────────────────────────────────────────────

  private async handleNotifyFrame(
    panel: vscode.WebviewPanel,
    frame: WebviewNotifyFrame,
  ): Promise<void> {
    const items: string[] = frame.actionLabel ? [frame.actionLabel] : [];
    let pick: string | undefined;
    try {
      switch (frame.kind) {
        case 'error':
          pick = await vscode.window.showErrorMessage(frame.message, ...items);
          break;
        case 'warning':
          pick = await vscode.window.showWarningMessage(frame.message, ...items);
          break;
        case 'success':
        case 'info':
        default:
          pick = await vscode.window.showInformationMessage(frame.message, ...items);
          break;
      }
    } catch (error) {
      this.deps.logger.error(
        { err: error, kind: frame.kind } as Record<string, unknown>,
        'Failed to surface webview notification',
      );
      return;
    }

    if (frame.actionId && frame.actionLabel && pick === frame.actionLabel) {
      const reply: WebviewNotifyActionReply = {
        type: 'host:notify:action',
        actionId: frame.actionId,
      };
      void panel.webview.postMessage(reply);
    }
  }

  private async dispatchApi(
    method: string,
    params: unknown,
    traceId: string,
  ): Promise<ApiResponse<unknown>> {
    try {
      const data = await dispatchMethod(
        this.deps.registry,
        this.deps.services,
        method,
        params ?? {},
        // The VS Code extension host is intrinsically trusted: every
        // caller is either the user's own webview or another extension
        // the editor has already activated. We bypass the capability
        // gate with `trusted: true`.
        { traceId, caller: { trusted: true } },
      );
      return { success: true, data, error: null };
    } catch (error) {
      const forge = toVnextForgeError(error, method, traceId);
      this.deps.logger.error(
        { ...forge.toLogEntry() } as Record<string, unknown>,
        'Extension RPC handler error',
      );
      const userMessage = forge.toUserMessage();
      return {
        success: false,
        data: null,
        error: {
          code: userMessage.code,
          message: userMessage.message,
          traceId: forge.traceId ?? traceId,
          details: forge.context?.details as Record<string, unknown> | undefined,
        },
      };
    }
  }

  // ── LSP tunnel ────────────────────────────────────────────────────────────

  private handleLspFrame(panel: vscode.WebviewPanel, frame: WebviewLspFrame): void {
    switch (frame.event) {
      case 'connect':
        this.openLspSession(panel, frame.sessionId);
        return;
      case 'message': {
        const transport = this.activeLspTransports.get(frame.sessionId);
        if (transport && typeof frame.data === 'string') {
          transport.deliverMessage(frame.data);
        }
        return;
      }
      case 'disconnect':
        this.closeLspSession(frame.sessionId);
        return;
    }
  }

  private openLspSession(panel: vscode.WebviewPanel, sessionId: string): void {
    if (this.activeLspTransports.has(sessionId)) return;

    const transport = createWebviewLspTransport(panel, sessionId);
    this.activeLspTransports.set(sessionId, transport);
    this.lspSessionOwner.set(sessionId, panel);

    void this.deps.lspBridge.connect(sessionId, transport).catch((err) => {
      this.deps.logger.error({ err, sessionId }, 'LSP bridge connect failed');
      this.activeLspTransports.delete(sessionId);
      this.lspSessionOwner.delete(sessionId);
      transport.close(1011, 'LSP bridge unavailable');
    });
  }

  private closeLspSession(sessionId: string): void {
    const transport = this.activeLspTransports.get(sessionId);
    if (!transport) return;
    this.activeLspTransports.delete(sessionId);
    this.lspSessionOwner.delete(sessionId);
    transport.deliverClose();
  }

  private tearDownLspSessionsForPanel(panel: vscode.WebviewPanel): void {
    const sessionIds = [...this.lspSessionOwner.entries()]
      .filter(([, owner]) => owner === panel)
      .map(([id]) => id);
    for (const sessionId of sessionIds) {
      this.closeLspSession(sessionId);
    }
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function isApiRequest(value: unknown): value is WebviewApiRequest {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    (value as { type: unknown }).type === 'api' &&
    typeof (value as { requestId?: unknown }).requestId === 'string' &&
    typeof (value as { method?: unknown }).method === 'string'
  );
}

function isLspFrame(value: unknown): value is WebviewLspFrame {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    v.type === 'lsp' &&
    typeof v.sessionId === 'string' &&
    (v.event === 'connect' || v.event === 'message' || v.event === 'disconnect')
  );
}

function isOpenWorkspaceFileFrame(value: unknown): value is WebviewOpenWorkspaceFileFrame {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return v.type === 'host:open-workspace-file' && typeof v.absolutePath === 'string';
}

function isOpenDesignerFrame(value: unknown): value is WebviewOpenDesignerFrame {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return v.type === 'host:open-designer' && typeof v.absolutePath === 'string';
}

function isNotifyFrame(value: unknown): value is WebviewNotifyFrame {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.type !== 'host:notify') return false;
  if (typeof v.message !== 'string') return false;
  return v.kind === 'info' || v.kind === 'success' || v.kind === 'warning' || v.kind === 'error';
}

function isLogFrame(value: unknown): value is WebviewLogFrame {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.type !== 'host:log') return false;
  if (typeof v.scope !== 'string' || typeof v.message !== 'string') return false;
  if (typeof v.timestamp !== 'string') return false;
  return v.level === 'debug' || v.level === 'info' || v.level === 'warn' || v.level === 'error';
}

function isDiagnosticsFrame(value: unknown): value is WebviewDiagnosticsFrame {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return v.type === 'host:diagnostics' && Array.isArray(v.diagnostics);
}

function isStatusFrame(value: unknown): value is WebviewStatusFrame {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return v.type === 'host:status' && typeof v.status === 'object' && v.status !== null;
}

function isPublishFrame(value: unknown): value is WebviewPublishFrame {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return v.type === 'host:publish' && typeof v.filePath === 'string';
}

function isSaveFileFrame(value: unknown): value is WebviewSaveFileFrame {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return v.type === 'host:save-file' && typeof v.fileName === 'string' && typeof v.content === 'string';
}

function toVnextForgeError(error: unknown, method: string, traceId: string): VnextForgeError {
  if (error instanceof VnextForgeError) return error;
  return new VnextForgeError(
    ERROR_CODES.INTERNAL_UNEXPECTED,
    error instanceof Error ? error.message : 'Unexpected error',
    { source: `MessageRouter.dispatch[${method}]`, layer: 'presentation' },
    traceId,
  );
}
