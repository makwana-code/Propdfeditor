const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { getSessionJournalPath, recoverDocumentSession } = require('./session-journal.cjs');

test('session journal survives an abrupt process exit and is recoverable in a fresh process', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'propdf-crash-recovery-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const originalPath = path.join(dir, 'original.pdf');
  const editedPath = path.join(dir, 'edited.pdf');
  const userDataPath = path.join(dir, 'user-data');
  await fs.writeFile(originalPath, 'original PDF fixture');
  await fs.writeFile(editedPath, 'edited PDF fixture');
  const originalStat = await fs.stat(originalPath);
  const sessionJournalPath = getSessionJournalPath(userDataPath, originalPath);
  const document = {
    originalPath,
    originalSizeBytes: originalStat.size,
    originalModifiedMs: originalStat.mtimeMs,
    path: editedPath,
    sessionJournalPath,
    undoStack: [originalPath],
    redoStack: []
  };

  const modulePath = path.join(__dirname, 'session-journal.cjs');
  const childScript = [
    "const { persistDocumentSession } = require(" + JSON.stringify(modulePath) + ");",
    "const document = JSON.parse(process.argv[1]);",
    "persistDocumentSession(document).then(() => process.exit(23)).catch(error => { console.error(error); process.exit(1); });"
  ].join('\n');
  const child = spawnSync(process.execPath, ['-e', childScript, JSON.stringify(document)], {
    encoding: 'utf8',
    timeout: 10000
  });

  assert.equal(child.error, undefined, child.error?.message);
  assert.equal(child.status, 23, child.stderr || 'Child process did not reach the simulated abrupt-exit point.');
  assert.equal(child.signal, null);
  await fs.access(sessionJournalPath);

  const recovered = await recoverDocumentSession({
    journalPath: sessionJournalPath,
    originalPath,
    originalStat,
    validatePdf: async candidate => candidate === editedPath ? { pageCount: 2 } : { pageCount: 1 }
  });

  assert.equal(recovered.currentPath, editedPath);
  assert.equal(recovered.recoveredSession, true);
  assert.deepEqual(recovered.undoStack, [originalPath]);
  assert.deepEqual(recovered.redoStack, []);
});
