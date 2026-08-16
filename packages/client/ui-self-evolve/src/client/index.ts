/**
 * Feedback-driven self-evolution plugin, browser half: the FeedbackBar entry
 * in the conversation.input.dock strip, plus the Self-Evolve settings section
 * (the pending-issue review board). Submitting one feedback note goes through
 * the generated selfEvolve Remote; skip and mute are browser-local only, so an
 * unanswered prompt never starts the evolution flow.
 * @module @deepseek-ai/dsh-client-ui-self-evolve/client
 */

import type { ClientContext, SessionId } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: pulls the generated Remote API and ctx.remote merge through the Client assembly boundary.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: pulls the ui-conversation SlotMap merge (the input.dock entry).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the settings shell's SlotMap merge (the settings.section entry).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { FeedbackDock } from './FeedbackBar.tsx'
import { SelfEvolveSection } from './SelfEvolveSection.tsx'
import type { SelfEvolveSectionInjected } from './SelfEvolveSection.tsx'
import type { FeedbackBarActions } from './slots.ts'
import { en, zh, type SelfEvolveKey } from './locales.ts'

export { FeedbackDock } from './FeedbackBar.tsx'
export { SelfEvolveSection } from './SelfEvolveSection.tsx'
export type { SelfEvolveSectionInjected, SelfEvolveSectionProps } from './SelfEvolveSection.tsx'
export type { FeedbackBarActions } from './slots.ts'
export type { SelfEvolveKey } from './locales.ts'

/** Dictionary namespace owned by this plugin. */
const NS = 'self-evolve'

/** Required services: the slot registry, the Remote namespace, and the copy. */
export const inject = ['slots', 'remote', 'remote.selfEvolve', 'locale']

/**
 * Client plugin body: the FeedbackBar dock entry with its submit verb, and the
 * review-board settings section.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-self-evolve: dictionaries')

  const t = ctx.locale.bind(NS) as (key: SelfEvolveKey) => string

  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'self-evolve',
    order: 20,
    locale: NS,
    inject: (sessionId: SessionId): FeedbackBarActions => ({
      onSubmit: async (turn, text) => {
        return await ctx.remote.selfEvolve.submitFeedback({ sessionId, turn, text })
      },
    }),
  }, FeedbackDock))

  const sectionInjected = (): SelfEvolveSectionInjected => ({
    t,
    listPendingIssues: () => ctx.remote.selfEvolve.listPendingIssues(),
    setIssueStatus: request => ctx.remote.selfEvolve.setIssueStatus(request),
    generateProposal: request => ctx.remote.selfEvolve.generateProposal(request),
    generatePluginDraft: request => ctx.remote.selfEvolve.generatePluginDraft(request),
    getIssueProgress: request => ctx.remote.selfEvolve.getIssueProgress(request),
    runSafetyCheck: request => ctx.remote.selfEvolve.runSafetyCheck(request),
    approveAndMount: request => ctx.remote.selfEvolve.approveAndMount(request),
  })

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'self-evolve',
    order: 50,
    label: () => t('review.nav'),
    inject: sectionInjected,
  }, SelfEvolveSection))
}
