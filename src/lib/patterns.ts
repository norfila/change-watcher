/**
 * Patterns for watched files and routine notes:
 *   Rules/       everything in a folder of that name, at any depth
 *   AGENTS.md    a file of that name, in any folder
 *   docs/a.md    that path, from the project folder on
 *   *.lock       `*` stands for any text without a slash
 */
export function matches(pattern: string, path: string): boolean {
  const clean = pattern.trim().replaceAll('\\', '/').replace(/^\//, '');
  if (!clean) return false;
  const source = clean.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*');
  if (clean.endsWith('/')) return new RegExp(`(^|/)${source}`, 'i').test(path);
  if (clean.includes('/')) return new RegExp(`^${source}$`, 'i').test(path);
  return new RegExp(`(^|/)${source}$`, 'i').test(path);
}

export const matchesAny = (patterns: string[], path: string) => patterns.some(pattern => matches(pattern, path));
