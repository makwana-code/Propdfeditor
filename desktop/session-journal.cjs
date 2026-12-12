const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');

function getSessionJournalPath(userDataPath, originalPath) {
  const key = createHash('sha256').update(path.resolve(originalPath).toLowerCase()).digest('hex');
  return path.join(userDataPath, 'pdf-sessions', key + '.json');
}

async function persistDocumentSession(document) {
  if (!document.sessionJournalPath) return;
  const directory = path.dirname(document.sessionJournalPath);
  await fs.mkdir(directory, { recursive: true });
  const payload = {
    version: 1,
    originalPath: document.originalPath,
    originalSizeBytes: document.originalSizeBytes,
    originalModifiedMs: document.originalModifiedMs,
    currentPath: document.path,
    undoStack: (document.undoStack || []).slice(-50),
    redoStack: (document.redoStack || []).slice(-50),
    updatedAt: new Date().toISOString()
  };
  const temporaryPath = document.sessionJournalPath + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temporaryPath, JSON.stringify(payload), { encoding: 'utf8', flag: 'wx' });
    await fs.rename(temporaryPath, document.sessionJournalPath);
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw error;
  }
}

async function recoverDocumentSession({ journalPath, originalPath, originalStat, validatePdf }) {
  const fallback = { currentPath: originalPath, undoStack: [], redoStack: [], recoveredSession: false };
  try {
    const journal = JSON.parse(await fs.readFile(journalPath, 'utf8'));
    const sameOriginal = journal.version === 1 &&
      typeof journal.originalPath === 'string' &&
      path.resolve(journal.originalPath).toLowerCase() === path.resolve(originalPath).toLowerCase() &&
      journal.originalSizeBytes === originalStat.size &&
      journal.originalModifiedMs === originalStat.mtimeMs;
    if (!sameOriginal || typeof journal.currentPath !== 'string') return fallback;
    const candidate = path.resolve(journal.currentPath);
    const candidateStat = await fs.stat(candidate);
    if (!candidateStat.isFile() || candidateStat.size < 1) return fallback;
    const candidateInfo = await validatePdf(candidate);
    if (!Number.isSafeInteger(candidateInfo.pageCount) || candidateInfo.pageCount < 1) return fallback;
    const validHistory = async (items) => {
      if (!Array.isArray(items)) return [];
      const result = [];
      for (const item of items.slice(-50)) {
        if (typeof item !== 'string') continue;
        try { if ((await fs.stat(item)).isFile()) result.push(path.resolve(item)); } catch {}
      }
      return result;
    };
    return {
      currentPath: candidate,
      undoStack: await validHistory(journal.undoStack),
      redoStack: await validHistory(journal.redoStack),
      recoveredSession: candidate.toLowerCase() !== path.resolve(originalPath).toLowerCase()
    };
  } catch {
    return fallback;
  }
}

module.exports = { getSessionJournalPath, persistDocumentSession, recoverDocumentSession };
