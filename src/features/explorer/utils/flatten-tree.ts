import type { FsEntry } from '../types/explorer.types';

export type FlattenedTreeNode =
  | {
      kind: 'entry';
      key: string;
      entry: FsEntry;
      depth: number;
      isExpanded: boolean;
    }
  | {
      kind: 'empty';
      key: string;
      parentPath: string;
      depth: number;
    };

/**
 * Flattens the expanded directory tree into a single linear array so
 * VirtualList can render only the visible viewport rows even when thousands
 * of files are expanded.
 */
export function flattenExplorerTree(
  rootPath: string,
  entriesByDir: Record<string, FsEntry[]>,
  expandedPaths: Record<string, boolean>,
): FlattenedTreeNode[] {
  const result: FlattenedTreeNode[] = [];
  const visited = new Set<string>();

  const visit = (dirPath: string, depth: number) => {
    if (visited.has(dirPath)) return;
    visited.add(dirPath);
    const entries = entriesByDir[dirPath];
    if (!entries) return;

    for (const entry of entries) {
      const isExpanded = entry.isDir && Boolean(expandedPaths[entry.path]);
      result.push({
        kind: 'entry',
        key: entry.path,
        entry,
        depth,
        isExpanded,
      });

      if (isExpanded) {
        const children = entriesByDir[entry.path];
        if (children && children.length > 0) {
          visit(entry.path, depth + 1);
        } else {
          result.push({
            kind: 'empty',
            key: `empty:${entry.path}`,
            parentPath: entry.path,
            depth: depth + 1,
          });
        }
      }
    }
  };

  visit(rootPath, 0);
  return result;
}
