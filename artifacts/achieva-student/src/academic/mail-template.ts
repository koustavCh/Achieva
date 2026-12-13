import type { Course, Task } from './types.ts'

export const templateStyles = {
  checkin: {
    label: 'Study check-in',
    subject: 'Achieva study check-in',
    text: 'Set aside a little time to review the material. If a topic feels unclear, ask your instructor for help.',
  },
  plan: {
    label: 'Make a plan',
    subject: 'Plan your study time with Achieva',
    text: 'Choose a time to start and add it to your study planner. Break the work into two or three small steps.',
  },
  support: {
    label: 'Offer support',
    subject: 'A reminder from Achieva',
    text: 'If you are unsure where to start, bring a question or a draft to office hours. Your instructor can help you decide what to work on next.',
  },
}
export type MailTemplate = { style: keyof typeof templateStyles; note: string }
export const defaultTemplate: MailTemplate = { style: 'checkin', note: '' }
export const noteLimit = 360
export function validTemplate(value: unknown): value is MailTemplate {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 2
  )
    return false
  const { style, note } = value as Partial<MailTemplate>
  return (
    typeof style === 'string' &&
    Object.hasOwn(templateStyles, style) &&
    typeof note === 'string' &&
    note.length <= noteLimit &&
    !/[\u0000-\u0009\u000b-\u001f\u007f]/.test(note)
  )
}
// Identical formatting in the instructor's live preview and the Worker.
// Keep academic details out of the subject and never accept an HTML payload.
export function renderReminder(
  course: Pick<Course, 'code' | 'name' | 'section' | 'semester' | 'year'>,
  task: Pick<Task, 'title' | 'due' | 'kind'>,
  template = defaultTemplate,
  detail = '',
) {
  const { subject, text } = templateStyles[template.style]
  const title = [
    course.code,
    course.name,
    course.section && 'Section ' + course.section,
    course.semester && course.year && course.semester + ' ' + course.year,
  ]
    .filter(Boolean)
    .join(' · ')
  const due = new Date(task.due).toUTCString().replace(' GMT', ' UTC')
  const note = template.note.trim()
  const body = [
    'Here’s a study reminder for this task.',
    [title, task.title + ' (' + task.kind + ')' + detail, 'Due ' + due].join('\n'),
    text,
    note && 'From your instructor\n' + note,
    'Achieva uses an illustrative model to suggest reminders. This message has no effect on your grade.',
    'To stop these emails, contact your instructor.',
  ]
    .filter(Boolean)
    .join('\n\n')
  return { subject, body }
}
