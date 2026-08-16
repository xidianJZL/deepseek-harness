# @deepseek-ai/dsh-client-ui-self-evolve

English | [中文](README.zh.md)

Browser half of feedback-driven self-evolution: the `FeedbackBar` docked above the message composer through the `conversation.input.dock` slot. After a completed turn it offers three non-blocking choices — write feedback, skip, or mute (session-local). Submitting one note goes through the generated `selfEvolve` Remote; skip and mute are browser-local only, so an unanswered prompt never starts the evolution flow.

The bar reads the completed-turn facts off the owner share (`session.running`, `session.turnEnds`) and calls the injected `onSubmit` verb, which is bound to the session id at registration. The turn number, running state, and note text never enter a model request.

## Model Experience

### Feedback bar state

#### What the model sees

Nothing. The bar is browser-local chrome; a submitted note travels through the `selfEvolve.submitFeedback` Remote and the Host appends a log-only `evolve/feedback` event that is absent from `deriveMessages()`.

#### Token effect

Zero. No feedback text, turn number, or id from this package enters a model request.

#### KV Cache effect

Independent. Showing or submitting the bar does not touch a model request prefix and cannot invalidate an otherwise reusable provider cache entry.

## Known Limitations and Deferred Work

- **Mute and skip state are browser-local** — the per-session "don't ask again" and dismissed-turn state live in component state and reset on reload; the M1 milestone moves them into a persisted per-session slot store.
- **No issue panel yet** — the M1 milestone adds the pending-issue decision surface; today only the feedback capture bar ships.
