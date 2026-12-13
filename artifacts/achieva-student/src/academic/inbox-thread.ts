import type { InboxMessage, InboxReply } from './inbox-types.ts'

// A failed status read is distinct from a reservation confirmed by the server.
// Keep its warning in the open thread, independently of the editable draft.
export type Thread = InboxMessage & { unchecked?: string[] }

export function hasUnconfirmed(thread: Thread) {
  return thread.pending.length > 0 || !!thread.unchecked?.length
}

export function withReceipt(thread: Thread, receipt: InboxReply): Thread {
  return {
    ...thread,
    read: true,
    replies: [...thread.replies, receipt],
    pending: thread.pending.filter((r) => r.requestId !== receipt.requestId),
    unchecked: thread.unchecked?.filter((id) => id !== receipt.requestId),
  }
}

export async function checkSubmission(
  thread: Thread,
  requestId: string,
  read: () => Promise<InboxMessage>,
): Promise<Thread> {
  try {
    const latest = await read()
    if (latest.id === thread.id) return latest
  } catch {
    // Keep the existing conversation when the provider is also unreachable for reads.
  }
  return { ...thread, unchecked: [...new Set([...(thread.unchecked ?? []), requestId])] }
}
