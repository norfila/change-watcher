export interface FolderRow { kind: 'folder'; path: string; label: string; depth: number; files: number; open: boolean }
export interface FileRow<T> { kind: 'file'; file: T; depth: number }

interface Node<T> { path: string; label: string; folders: Map<string, Node<T>>; files: T[]; count: number }

/** `a/b/c.md` lies in `a` and `a/b`. */
export const foldersOf = (path: string) => [...path.matchAll(/\//g)].map(({ index }) => path.slice(0, index));

/** The rows on the screen, folders before files. Folders that hold nothing but one folder share a row. */
export function treeRows<T extends { path: string }>(files: T[], isOpen: (folder: string) => boolean): (FolderRow | FileRow<T>)[] {
  const node = (path: string, label: string): Node<T> => ({ path, label, folders: new Map(), files: [], count: 0 });
  const top = node('', '');
  for (const file of files) {
    let at = top;
    for (const path of foldersOf(file.path)) {
      let next = at.folders.get(path);
      if (!next) at.folders.set(path, next = node(path, path.slice(path.lastIndexOf('/') + 1)));
      next.count += 1;
      at = next;
    }
    at.files.push(file);
  }
  const rows: (FolderRow | FileRow<T>)[] = [];
  const add = (parent: Node<T>, depth: number) => {
    for (let folder of [...parent.folders.values()].sort((a, b) => a.label.localeCompare(b.label))) {
      let { label } = folder;
      while (!folder.files.length && folder.folders.size === 1) {
        [folder] = folder.folders.values();
        label += `/${folder.label}`;
      }
      const open = isOpen(folder.path);
      rows.push({ kind: 'folder', path: folder.path, label, depth, files: folder.count, open });
      if (open) add(folder, depth + 1);
    }
    for (const file of parent.files.toSorted((a, b) => a.path.localeCompare(b.path))) rows.push({ kind: 'file', file, depth });
  };
  add(top, 0);
  return rows;
}
