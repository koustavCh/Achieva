import { useId, useRef, useState, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import { useWorkspace } from './workspace'
import { toggleCourse, unrestricted } from './course-scope'
import './course-filter.css'

export function CourseFilter({
  label = 'Filter by course',
  className = '',
}: {
  label?: string
  className?: string
}) {
  const { scope, setScope, student, view, data } = useWorkspace()
  const personal = view === 'student'
  const courses = data.courses.filter((c) => !personal || student?.courseIds.includes(c.id))
  const { ids, match } = scope
  const selected = courses.filter((c) => ids.includes(c.id))
  const count = selected.length
  const showMatch = count > 1 && !personal
  const summary =
    count === 0
      ? 'All courses'
      : count === 1
        ? selected[0].code + ' · ' + selected[0].name
        : count + ' courses selected'
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const uid = useId()
  const close = () => {
    setOpen(false)
    button.current?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    if (!open || !panel.current || !button.current) return
    const pop = panel.current,
      trigger = button.current
    const position = () => {
      const r = trigger.getBoundingClientRect(),
        pad = 10
      const topSpace = r.top - pad - 6
      const bottomSpace = window.innerHeight - r.bottom - pad - 6
      const above = bottomSpace < Math.min(414, pop.scrollHeight + 8) && topSpace > bottomSpace
      const max = Math.max(180, above ? topSpace : bottomSpace)
      pop.style.maxHeight = Math.min(max, window.innerHeight - 2 * pad) + 'px'
      pop.style.left = Math.max(pad, Math.min(r.left, window.innerWidth - pop.offsetWidth - pad)) + 'px'
      const y = above ? r.top - pop.offsetHeight - 6 : r.bottom + 6
      pop.style.top = Math.max(pad, Math.min(y, window.innerHeight - pop.offsetHeight - pad)) + 'px'
    }
    const outside = (e: Event) => {
      if (e.target instanceof Node && !pop.contains(e.target) && !trigger.contains(e.target))
        setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
      }
    }
    position()
    const resize = new ResizeObserver(position)
    resize.observe(pop)
    resize.observe(trigger)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    pop.querySelector<HTMLElement>('input:checked, input')?.focus({ preventScroll: true })
    return () => {
      resize.disconnect()
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open])
  return (
    <>
      <button
        ref={button}
        type="button"
        className={'cfButton ' + className}
        aria-label={label}
        aria-describedby={uid + '-value' + (showMatch ? ' ' + uid + '-match' : '')}
        title={count ? selected.map((c) => c.code + ' · ' + c.name).join(', ') : summary}
        aria-haspopup="dialog"
        aria-controls={open ? uid : undefined}
        aria-expanded={open}
        data-filtered={!!count}
        onClick={() => setOpen((v) => !v)}
      >
        <span id={uid + '-value'}>{summary}</span>
        {showMatch && <small id={uid + '-match'}>{match === 'all' ? 'All' : 'Any'}</small>}
        <ChevronDown size={16} />
      </button>
      {open &&
        createPortal(
          <div
            id={uid}
            className="cfMenu"
            ref={panel}
            role="dialog"
            aria-label="Select courses"
            onKeyDown={(e) => {
              if (e.key !== 'Tab') return
              const focusable = panel.current?.querySelectorAll('button,input')
              if (!focusable?.length) return
              if (
                (e.shiftKey && e.target === focusable[0]) ||
                (!e.shiftKey && e.target === focusable[focusable.length - 1])
              ) {
                e.preventDefault()
                close()
              }
            }}
          >
            <button
              type="button"
              className="cfAll"
              aria-pressed={!count}
              onClick={() => setScope(unrestricted)}
            >
              <span>All courses</span>
              {count ? <span>Reset</span> : <Check size={17} />}
            </button>
            <div className="cfOptions">
              {courses.map((c) => (
                <label key={c.id}>
                  <input
                    type="checkbox"
                    checked={ids.includes(c.id)}
                    onChange={() =>
                      setScope(
                        toggleCourse(
                          scope,
                          c.id,
                          courses.map((x) => x.id),
                        ),
                      )
                    }
                  />
                  <span>
                    <b>{c.code}</b> · {c.name}
                  </span>
                </label>
              ))}
            </div>
            {showMatch && (
              <div className="cfMatch">
                <div>Students enrolled in</div>
                <div className="cfSwitch" role="group" aria-label="Match enrollment">
                  {(['any', 'all'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={match === mode}
                      onClick={() => setScope({ ids, match: mode })}
                    >
                      {mode === 'any' ? 'Any selected course' : 'All selected courses'}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="cfFoot">
              <span aria-live="polite">{!count ? 'All courses' : count + ' selected'}</span>
              <button type="button" className="btn primary" onClick={close}>
                Done
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
