import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

function resolveExistingParent(path) {
  try {
    return realpathSync(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('OWNER_DATA_FILE and the asset directories must not use dangling symlinks.');
    }
    const parent = dirname(path);
    if (parent === path) throw error;
    return join(resolveExistingParent(parent), basename(path));
  }
}

function isInside(path, root) {
  const location = relative(root, path);
  return location === '' || (!isAbsolute(location) && location !== '..' && !location.startsWith('..' + sep));
}

export function databasePath(filename, project = process.cwd()) {
  const path = resolve(project, filename);
  const storage = resolveExistingParent(path);
  for (const directory of ['dist', 'public']) {
    const root = resolve(project, directory);
    if (isInside(path, root) || isInside(storage, resolveExistingParent(root))) {
      throw new Error('OWNER_DATA_FILE must be outside dist and public.');
    }
  }
  return path;
}
