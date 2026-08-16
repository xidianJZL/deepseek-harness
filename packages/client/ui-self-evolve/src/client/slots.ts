/**
 * FeedbackBar's injected face. The target 'conversation.input.dock' slot is
 * declared and typed by ui-conversation; this package only contributes the
 * entry, so no SlotMap merge lives here. The turn number and running state
 * arrive through the owner share (`session`), not this face — inject carries
 * only the submit verb (bound to the session id at registration).
 */

import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { SubmitFeedbackResult } from '@deepseek-ai/dsh-self-evolve/types'

/** Settled outcome of one feedback submission, rendered inline by the strip. */
export type FeedbackActionResult = RemoteResult<SubmitFeedbackResult>

/** Injected business face of the FeedbackBar dock entry. */
export interface FeedbackBarActions {
  /**
   * Submit one turn-level feedback note against the addressed turn.
   * @param turn - the completed turn the feedback describes.
   * @param text - human-authored feedback text.
   */
  onSubmit: (turn: number, text: string) => Promise<FeedbackActionResult>
}
