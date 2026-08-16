/**
 * Plugin-draft naming: derives a `jzl-`-prefixed name from an issue title, or
 * validates a bump-version target against the D10 boundary (only `jzl-*`
 * plugins may be bumped). Pure functions.
 * @module @deepseek-ai/dsh-self-evolve/src/evolve/naming
 */

/**
 * Turn an issue title into a kebab-case slug fragment.
 * @param title - the issue title.
 * @returns the kebab-case slug.
 */
export function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return slug === '' ? 'plugin' : slug
}

/** Result of resolving one draft's plugin identity. */
export interface DraftName {
  /** Full plugin name the draft will register. */
  readonly name: string
  /** Whether the draft creates a new plugin or bumps an existing one. */
  readonly kind: 'new' | 'existing'
}

/**
 * Resolve the plugin name for one draft.
 * @param mode - create a new plugin or bump an existing one.
 * @param title - issue title used to derive a new plugin's slug.
 * @param prefix - the new-plugin name prefix (D1: `jzl`).
 * @param target - the existing plugin name for bump-version.
 * @throws when bump-version lacks a target or names a non-`jzl-*` plugin (D10).
 * @returns the resolved plugin name.
 */
export function draftPluginName(
  mode: 'create-new' | 'bump-version',
  title: string,
  prefix: string,
  target?: string,
): DraftName {
  if (mode === 'create-new') {
    return { name: `${prefix}-${slugify(title)}`, kind: 'new' }
  }
  if (target === undefined || target === '') {
    throw new Error('self-evolve: bump-version requires a target plugin name')
  }
  if (!target.startsWith(`${prefix}-`)) {
    throw new Error(`self-evolve: bump-version only supports '${prefix}-*' plugins (D10), got '${target}'`)
  }
  return { name: target, kind: 'existing' }
}
