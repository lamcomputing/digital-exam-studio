import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

/**
 * Thrown when the data file exists but cannot be used and no valid backup is available.
 * Callers must NOT fall back to sample data: the next write would destroy the original.
 */
export class StoreUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoreUnavailableError';
  }
}

function writeFileAtomic(filePath: string, content: string): void {
  const tmpFile = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    const fd = fs.openSync(tmpFile, 'w');
    try {
      fs.writeFileSync(fd, content, 'utf-8');
      // Flush to disk before the rename so a power cut cannot leave an empty file behind
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpFile, filePath);
  } catch (err) {
    fs.rmSync(tmpFile, { force: true });
    throw err;
  }
}

export interface JsonFileStore<T> {
  read(): T;
  mutate<R>(mutator: (data: T) => R): Promise<R>;
}

/**
 * JSON file store with a mirrored backup.
 * - `parse` must throw when the decoded JSON does not have the expected shape.
 * - Missing file and missing backup: starts from `createInitial()`.
 * - Damaged file: keeps a `.corrupt-<timestamp>` copy, then restores the backup.
 * - Damaged file without a valid backup: throws and leaves the file untouched.
 */
export function createJsonFileStore<T>(options: {
  filePath: string;
  createInitial: () => T;
  parse: (raw: unknown) => T;
}): JsonFileStore<T> {
  const { filePath, createInitial, parse } = options;
  const backupPath = `${filePath}.bak`;

  const load = (target: string): T => parse(JSON.parse(fs.readFileSync(target, 'utf-8')));

  const write = (data: T): void => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const content = JSON.stringify(data, null, 2);
    writeFileAtomic(filePath, content);
    try {
      writeFileAtomic(backupPath, content);
    } catch (err) {
      // The main file is already saved, so a failed backup must not fail the request
      console.error('[store] Could not update the backup file:', err);
    }
  };

  const read = (): T => {
    const mainExists = fs.existsSync(filePath);
    if (!mainExists && !fs.existsSync(backupPath)) {
      const initial = createInitial();
      write(initial);
      return initial;
    }

    let mainError: unknown = new Error('data file is missing');
    if (mainExists) {
      try {
        return load(filePath);
      } catch (err) {
        mainError = err;
      }
    }

    let restored: T;
    try {
      restored = load(backupPath);
    } catch {
      console.error('[store] Data file is unusable and no valid backup exists:', mainError);
      throw new StoreUnavailableError('Data file is unusable and no valid backup exists.');
    }

    if (mainExists) {
      fs.copyFileSync(filePath, `${filePath}.corrupt-${Date.now()}`);
    }
    writeFileAtomic(filePath, fs.readFileSync(backupPath, 'utf-8'));
    console.error('[store] Data file was unusable; restored it from the backup:', mainError);
    return restored;
  };

  let queue: Promise<unknown> = Promise.resolve();

  const mutate = <R>(mutator: (data: T) => R): Promise<R> => {
    const next = queue.then(() => {
      const data = read();
      const result = mutator(data);
      write(data);
      return result;
    });
    // Keep the queue alive even if an individual mutation rejects
    queue = next.catch(() => {});
    return next;
  };

  return { read, mutate };
}
