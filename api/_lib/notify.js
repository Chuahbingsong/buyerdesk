/**
 * ============================================================
 *  HOOK: notifyNewMessage(conversation, message)
 *  Called by the Shopee webhook for every NEW buyer message.
 *  No-op for now. Web push comes next: look up push_subscriptions
 *  and send with web-push (VAPID_PRIVATE_KEY / VAPID_SUBJECT).
 *  Keep it fast and never throw: the webhook must answer in < 2s.
 * ============================================================
 */
// eslint-disable-next-line no-unused-vars
export async function notifyNewMessage(conversation, message) {
  // TODO(push): implement web push.
}
