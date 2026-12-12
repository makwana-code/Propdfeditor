const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { getSessionJournalPath, persistDocumentSession, recoverDocumentSession } = require('./session-journal.cjs');

test('session journal persists and recovers the active PDF version and undo history', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'propdf-session-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const originalPath = path.join(dir, 'original.pdf');
  const editedPath = path.join(dir, 'edited.pdf');
  await fs.writeFile(originalPath, 'original pdf bytes');
  await fs.writeFile(editedPath, 'edited pdf bytes');
  const originalStat = await fs.stat(originalPath);
  const journalPath = getSessionJournalPath(path.join(dir, 'user-data'), originalPath);
  const undoStack = Array.from({ length: 60 }, () => originalPath);
  const document = {
    originalPath, originalSizeBytes: originalStat.size, originalModifiedMs: originalStat.mtimeMs,
    path: editedPath, sessionJournalPath: journalPath, undoStack, redoStack: [originalPath]
  };
  await persistDocumentSession(document);
  const journal = JSON.parse(await fs.readFile(journalPath, 'utf8'));
  assert.equal(journal.undoStack.length, 50);
  assert.equal(journal.redoStack.length, 1);
  const recovered = await recoverDocumentSession({
    journalPath, originalPath, originalStat,
    validatePdf: async candidate => candidate === editedPath ? { pageCount: 3 } : { pageCount: 1 }
  });
  assert.equal(recovered.currentPath, editedPath);
  assert.equal(recovered.recoveredSession, true);
  assert.equal(recovered.undoStack.length, 50);
  assert.deepEqual(recovered.redoStack, [originalPath]);
});

test('session recovery rejects a changed original PDF', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'propdf-session-stale-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const originalPath = path.join(dir, 'original.pdf');
  const editedPath = path.join(dir, 'edited.pdf');
  await fs.writeFile(originalPath, 'original');
  await fs.writeFile(editedPath, 'edited');
  const originalStat = await fs.stat(originalPath);
  const journalPath = getSessionJournalPath(dir, originalPath);
  await persistDocumentSession({
    originalPath, originalSizeBytes: originalStat.size, originalModifiedMs: originalStat.mtimeMs,
    path: editedPath, sessionJournalPath: journalPath, undoStack: [originalPath], redoStack: []
  });
  await fs.writeFile(originalPath, 'original changed');
  const changedStat = await fs.stat(originalPath);
  const recovered = await recoverDocumentSession({
    journalPath, originalPath, originalStat: changedStat,
    validatePdf: async () => ({ pageCount: 1 })
  });
  assert.equal(recovered.recoveredSession, false);
  assert.equal(recovered.currentPath, originalPath);
  assert.deepEqual(recovered.undoStack, []);
});

test('session recovery safely ignores corrupt journals and invalid version files', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'propdf-session-invalid-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const originalPath = path.join(dir, 'original.pdf');
  const editedPath = path.join(dir, 'edited.pdf');
  const journalPath = getSessionJournalPath(dir, originalPath);
  await fs.writeFile(originalPath, 'original');
  await fs.writeFile(editedPath, 'edited');
  const originalStat = await fs.stat(originalPath);
  await fs.mkdir(path.dirname(journalPath), { recursive: true });
  await fs.writeFile(journalPath, '{broken json');
  let recovered = await recoverDocumentSession({ journalPath, originalPath, originalStat, validatePdf: async () => ({ pageCount: 1 }) });
  assert.equal(recovered.currentPath, originalPath);
  const document = {
    originalPath, originalSizeBytes: originalStat.size, originalModifiedMs: originalStat.mtimeMs,
    path: editedPath, sessionJournalPath: journalPath, undoStack: [], redoStack: []
  };
  await persistDocumentSession(document);
  recovered = await recoverDocumentSession({ journalPath, originalPath, originalStat, validatePdf: async () => ({ pageCount: 0 }) });
  assert.equal(recovered.currentPath, originalPath);
  assert.equal(recovered.recoveredSession, false);
});
