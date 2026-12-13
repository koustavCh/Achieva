import { sampleCourses, sampleStudents } from '../sample-data'
import type { Data, Kind, Task, Grade, Student } from './types'

// Relative dates keep a newly opened sample workspace useful in any term.
export function seedData(): Data {
  const courses = sampleCourses.map(({ students: _, ...course }) => course)
  const students: Student[] = sampleStudents.map(({ scores: _, ...student }) => ({
    ...student,
    email: student.email.replace('@university.edu', '@example.com'),
    emailOptIn: false,
    demo: true,
  }))
  const additions: [string, string, number[]][] = [
    ['Jamie Park', 'Year 3', [0, 1, 3]],
    ['Olivia Lewis', 'Year 1', [1, 2]],
    ['Aiden Reyes', 'Year 2', [0, 2, 3]],
    ['Leila Wilson', 'Year 1', [0, 1, 2, 3]],
  ]
  additions.forEach(([name, year, idx], i) =>
    students.push({
      id: 'st-' + String(9 + i).padStart(2, '0'),
      name,
      year,
      email: name.toLowerCase().replace(' ', '.') + '@example.com',
      emailOptIn: false,
      demo: true,
      courseIds: idx.map((n) => courses[n].id),
    }),
  )
  const start = new Date()
  const at = (offset: number, hour = 17) => {
    const d = new Date(start)
    d.setDate(start.getDate() + offset)
    d.setHours(hour, 0, 0, 0)
    return d.toISOString()
  }
  const subjects = [
    [
      'Complexity',
      'Sorting',
      'Recursion',
      'Heaps',
      'Search trees',
      'Hash tables',
      'Shortest paths',
      'Graph traversal',
    ],
    [
      'Cell structure',
      'Membranes',
      'Transport',
      'Cell receptors',
      'Ligands',
      'Enzymes',
      'Kinases',
      'Signal cascades',
    ],
    [
      'Vectors',
      'Matrices',
      'Row reduction',
      'Linear maps',
      'Subspaces',
      'Basis and rank',
      'Determinants',
      'Eigenvalues',
    ],
    [
      'Supply',
      'Demand',
      'Elasticity',
      'Consumer choice',
      'Production',
      'Costs',
      'Market power',
      'Competition',
    ],
  ]
  const grades: Grade[] = [],
    tasks: Task[] = []
  const means = [91, 83, 74, 86, 92, 64, 84, 78, 87, 59, 70, 90]
  for (const [ci, course] of courses.entries()) {
    const add = (
      id: string,
      title: string,
      kind: Kind,
      day: number,
      maxPoints: number,
      hour = 17,
    ) => {
      const task = {
        id: course.id + '-' + id,
        courseId: course.id,
        title,
        kind,
        due: at(day, hour),
        maxPoints,
      }
      tasks.push(task)
      return task
    }
    for (let week = 0; week < 8; week++) {
      for (const type of ['Quiz', 'Assignment'] as const) {
        const q = type === 'Quiz'
        const task = add(
          (q ? 'q' : 'a') + week,
          subjects[ci][week] + (q ? ' quiz' : ' practice'),
          type,
          (week - 7) * 7 - (q ? 4 : 1),
          q ? 25 : 100,
        )
        students.forEach((s, si) => {
          if (!s.courseIds.includes(course.id)) return
          const delta = (q ? [-7, -1, -4, 1, 5, 0, 4, 8] : [-11, -7, -1, -5, -2, 2, -1, 3])[week]
          const jitter = ((si * 13 + ci * 3 + week * 2 + (q ? 5 : 2)) % 11) - 5
          const percent = Math.max(
            30,
            Math.min(
              100,
              means[si] +
                delta +
                jitter +
                (ci === 2 ? -3 : ci === 0 ? 2 : 0) -
                (week >= 5 && [5, 9, 10].includes(si) ? 8 : 0),
            ),
          )
          grades.push({
            studentId: s.id,
            taskId: task.id,
            points: Math.round((percent * task.maxPoints) / 100),
          })
        })
      }
    }
    const upcoming: [string, Kind, number, number][] = [
      ['Graph algorithms problem set', 'Assignment', 1, 100],
      ['Cell signaling quiz', 'Quiz', 2, 20],
      ['Eigenvalues practice', 'Assignment', 3, 50],
      ['Market structures slides', 'Project', 4, 100],
      ['Dynamic programming quiz', 'Quiz', 6, 25],
      ['Cell response lab', 'Lab', 7, 40],
      ['Linear algebra midterm', 'Exam', 8, 100],
      ['Microeconomics midterm', 'Exam', 10, 100],
    ]
    for (const k of [ci, ci + 4]) {
      const [name, kind, day, max] = upcoming[k]
      add('next' + k, name, kind, day, max, k === 1 ? 9 : 17)
    }
  }
  return {
    students,
    courses,
    tasks,
    grades,
    completed: {},
    dismissed: [],
    preferences: {},
    emailEnabled: false,
    plans: [
      {
        id: 'p1',
        studentId: 'st-01',
        courseId: 'cs-301',
        taskId: 'cs-301-next0',
        title: 'Practice graph algorithms',
        start: at(1, 10),
        minutes: 45,
        done: false,
      },
      {
        id: 'p2',
        studentId: 'st-01',
        courseId: 'bio-115',
        taskId: 'bio-115-next1',
        title: 'Review signaling pathways',
        start: at(1, 14),
        minutes: 30,
        done: false,
      },
    ],
    reminders: [
      {
        id: 'r1',
        studentId: 'st-01',
        title: 'Review notes before the quiz',
        courseId: 'bio-115',
        taskId: 'bio-115-next1',
        at: at(1, 16),
        read: false,
      },
    ],
  }
}
