// Shared undo history for people and agents.
//
// When an agent starts a multi-step operation (begin_agent_session) we take a
// checkpoint and lock *user* undo, so a stray Cmd+Z can't tear a half-done
// agent edit apart. The lock shows its reason in the UI and can be lifted by
// hand. Ending the session puts the batch into review: the timeline shows a
// diff against the checkpoint, and the user approves or reverts it in one go.

import { applyCommand, describeCommand, prepareCommand, type Command } from './commands';
import type { Project } from './types';

export type Source = 'user' | 'agent';

export interface HistoryEntry {
  label: string;
  source: Source;
  before: Project;
  after: Project;
  commands: Command[];
  at: number;
}

export interface AgentSession {
  reason: string;
  startedAt: number;
  checkpoint: Project;
  /** User undo/redo is blocked while true. */
  locked: boolean;
}

export interface Review {
  reason: string;
  checkpoint: Project;
  endedAt: number;
}

export interface EditorDoc {
  doc: Project;
  past: HistoryEntry[];
  future: HistoryEntry[];
  session: AgentSession | null;
  review: Review | null;
}

export class HistoryLockedError extends Error {
  constructor(reason: string) {
    super(`Undo is locked while the agent works: ${reason}`);
    this.name = 'HistoryLockedError';
  }
}

const LIMIT = 300;

export function createEditorDoc(doc: Project): EditorDoc {
  return { doc, past: [], future: [], session: null, review: null };
}

export function execute(state: EditorDoc, command: Command, source: Source, label?: string): EditorDoc {
  const cmd = prepareCommand(command);
  const after = applyCommand(state.doc, cmd);
  if (after === state.doc) return state;
  const entry: HistoryEntry = { label: label ?? describeCommand(cmd), source, before: state.doc, after, commands: [cmd], at: Date.now() };
  return { ...state, doc: after, past: [...state.past, entry].slice(-LIMIT), future: [] };
}

function assertMayUndo(state: EditorDoc, source: Source) {
  if (source === 'user' && state.session?.locked) throw new HistoryLockedError(state.session.reason);
}

export function undo(state: EditorDoc, source: Source = 'user'): EditorDoc {
  assertMayUndo(state, source);
  const entry = state.past[state.past.length - 1];
  if (!entry) return state;
  // An agent may only step back through its own session.
  if (source === 'agent' && state.session && entry.at < state.session.startedAt) return state;
  return { ...state, doc: entry.before, past: state.past.slice(0, -1), future: [entry, ...state.future] };
}

export function redo(state: EditorDoc, source: Source = 'user'): EditorDoc {
  assertMayUndo(state, source);
  const entry = state.future[0];
  if (!entry) return state;
  return { ...state, doc: entry.after, past: [...state.past, entry], future: state.future.slice(1) };
}

export function beginAgentSession(state: EditorDoc, reason: string): EditorDoc {
  if (state.session) throw new Error(`An agent session is already running: ${state.session.reason}`);
  // Starting new agent work implicitly accepts any batch still waiting for review.
  return { ...state, review: null, session: { reason: reason || 'Agent edit', startedAt: Date.now(), checkpoint: state.doc, locked: true } };
}

export function endAgentSession(state: EditorDoc): EditorDoc {
  if (!state.session) return state;
  const { checkpoint, reason } = state.session;
  const changed = checkpoint !== state.doc;
  return { ...state, session: null, review: changed ? { reason, checkpoint, endedAt: Date.now() } : null };
}

export function unlockSession(state: EditorDoc): EditorDoc {
  if (!state.session) return state;
  return { ...state, session: { ...state.session, locked: false } };
}

/** Approve all: the reviewed state becomes the new baseline. */
export function approveReview(state: EditorDoc): EditorDoc {
  return { ...state, review: null };
}

/** Revert all: put the checkpoint back as one undoable step. */
export function revertReview(state: EditorDoc): EditorDoc {
  const review = state.review ?? (state.session ? { checkpoint: state.session.checkpoint, reason: state.session.reason } : null);
  if (!review) return state;
  const entry: HistoryEntry = {
    label: `Revert agent: ${review.reason}`, source: 'user', before: state.doc, after: review.checkpoint, commands: [], at: Date.now(),
  };
  return { ...state, doc: review.checkpoint, past: [...state.past, entry].slice(-LIMIT), future: [], review: null, session: null };
}

/** Replace the document wholesale (open project / new project). Clears history. */
export function resetDoc(doc: Project): EditorDoc {
  return createEditorDoc(doc);
}
