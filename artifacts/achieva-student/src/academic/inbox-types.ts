// Only inert message data crosses the authenticated instructor boundary.
export interface InboxSummary {
  id: string
  from: string // name or address shown in the list
  fromAddress: string // bare address if available
  subject: string
  receivedAt: string
  attachmentCount: number
  read?: boolean
  replied?: boolean
}
export interface InboxPage {
  messages: InboxSummary[]
  next: string | null
  mailbox: string
}
export interface InboxReply {
  requestId: string
  body: string
  to: string
  sentAt: string
}
export interface InboxMessage extends InboxSummary {
  text: string
  truncated: boolean
  attachments: { name: string; size: number | null }[]
  replyTo: string | null
  replies: InboxReply[]
}

export function replySubject(subject: string) {
  return /^re:/i.test(subject) ? subject : 'Re: ' + subject
}
