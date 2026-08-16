/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-self-evolve`.
 * @module @deepseek-ai/dsh-self-evolve/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-self-evolve'

/** Cordis companion plugin name. */
export const name = 'self-evolve-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant yet: `evolve/feedback` is an independent append-only
 * fact and the domain rows are value records with no cross-event relation.
 * The M1 analysis/issue lifecycle will introduce its own relation checks.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
