import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { StoreUnavailableError, createJsonFileStore } from '../../server/store';
import {
  DRAFT_MAX_AGE_MS,
  clearExamDraft,
  getRemainingSec,
  loadExamDraft,
  saveExamDraft,
  type ExamDraft,
} from './examDraft';

function setupStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-store-'));
  const filePath = path.join(dir, 'store.json');
  const store = createJsonFileStore<{ items: string[] }>({
    filePath,
    createInitial: () => ({ items: ['sample'] }),
    parse: (raw) => {
      const d = raw as { items?: unknown } | null;
      if (!d || !Array.isArray(d.items)) throw new Error('bad shape');
      return { items: d.items as string[] };
    },
  });
  return { dir, filePath, store };
}

test('store restores the latest data from backup when the main file is damaged', async () => {
  const { dir, filePath, store } = setupStore();
  await store.mutate((d) => d.items.push('result-1'));
  fs.writeFileSync(filePath, '{"items": ["sam');

  assert.deepEqual(store.read().items, ['sample', 'result-1']);
  assert.ok(fs.readdirSync(dir).some((f) => f.includes('.corrupt-')));
  await store.mutate((d) => d.items.push('result-2'));
  assert.deepEqual(store.read().items, ['sample', 'result-1', 'result-2']);
});

test('store refuses to read or write when neither file is usable, and keeps the original', async () => {
  const { filePath, store } = setupStore();
  store.read();
  fs.writeFileSync(filePath, 'damaged');
  fs.writeFileSync(`${filePath}.bak`, '');

  assert.throws(() => store.read(), StoreUnavailableError);
  await assert.rejects(store.mutate((d) => d.items.push('x')), StoreUnavailableError);
  assert.equal(fs.readFileSync(filePath, 'utf-8'), 'damaged');
});

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const draft: ExamDraft = {
  attemptId: 'ATT-1',
  startedAtMs: 1_000,
  savedAtMs: 2_000,
  currentPartIdx: 1,
  activeQuestionNumber: 7,
  answers: { q1: 'B' },
  flagged: {},
  notesText: '',
  savedQuotes: [],
  audioPlays: { 1: 2 },
};

test('draft round-trips per exam and candidate, and can be cleared', () => {
  const storage = memoryStorage();
  assert.equal(saveExamDraft('e1', 'Nguyễn  An', draft, storage), true);
  assert.deepEqual(loadExamDraft('e1', ' nguyễn an ', storage, 3_000), draft);
  assert.equal(loadExamDraft('e1', 'Trần Bình', storage, 3_000), null);
  assert.equal(loadExamDraft('e2', 'Nguyễn An', storage, 3_000), null);
  clearExamDraft('e1', 'Nguyễn An', storage);
  assert.equal(storage.length, 0);
});

test('expired drafts of any candidate are removed', () => {
  const storage = memoryStorage();
  saveExamDraft('e1', 'An', draft, storage);
  loadExamDraft('e9', 'Someone else', storage, draft.savedAtMs + DRAFT_MAX_AGE_MS + 1);
  assert.equal(storage.length, 0);
});

test('remaining time counts from the original start', () => {
  assert.equal(getRemainingSec(0, 60, 10 * 60_000), 50 * 60);
  assert.equal(getRemainingSec(0, 60, 90 * 60_000), 0);
  assert.equal(getRemainingSec(5_000, 60, 0), 3600);
});
