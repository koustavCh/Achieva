export type SampleCourse = {
  id: string
  code: string
  name: string
  instructor: string
  room: string
  section: string
  students: number
  color: string
}
export type SampleStudent = {
  id: string
  name: string
  email: string
  year: string
  courseIds: string[]
  scores: { midterm: number; quiz1: number; quiz2: number }
}
export type SampleEvent = {
  id: string
  day: number
  start: string
  end: string
  courseId: string
  kind: string
  room: string
}

export const sampleCourses: SampleCourse[] = [
  {
    id: 'cs-301',
    code: 'CS 301',
    name: 'Algorithms',
    instructor: 'Dr. Lena Ortiz',
    room: 'Science Hall 204',
    section: '01',
    students: 5,
    color: 'purple',
  },
  {
    id: 'bio-115',
    code: 'BIO 115',
    name: 'Cell Signaling',
    instructor: 'Prof. Imani Brooks',
    room: 'Life Sciences 110',
    section: '02',
    students: 5,
    color: 'green',
  },
  {
    id: 'math-240',
    code: 'MATH 240',
    name: 'Linear Algebra',
    instructor: 'Dr. Nathan Chen',
    room: 'Morrison 318',
    section: '01',
    students: 5,
    color: 'pink',
  },
  {
    id: 'econ-202',
    code: 'ECON 202',
    name: 'Microeconomics',
    instructor: 'Prof. Elise Laurent',
    room: 'West Hall 102',
    section: '03',
    students: 5,
    color: 'gold',
  },
]

export const sampleStudents: SampleStudent[] = [
  {
    id: 'st-01',
    name: 'Maya Patel',
    email: 'maya.patel@university.edu',
    year: 'Year 2',
    courseIds: ['cs-301', 'bio-115', 'math-240', 'econ-202'],
    scores: { midterm: 91, quiz1: 88, quiz2: 94 },
  },
  {
    id: 'st-02',
    name: 'Ari Kim',
    email: 'ari.kim@university.edu',
    year: 'Year 2',
    courseIds: ['cs-301', 'math-240'],
    scores: { midterm: 84, quiz1: 92, quiz2: 87 },
  },
  {
    id: 'st-03',
    name: 'Jordan Lee',
    email: 'jordan.lee@university.edu',
    year: 'Year 1',
    courseIds: ['bio-115', 'econ-202'],
    scores: { midterm: 78, quiz1: 81, quiz2: 85 },
  },
  {
    id: 'st-04',
    name: 'Sam Rivera',
    email: 'sam.rivera@university.edu',
    year: 'Year 3',
    courseIds: ['cs-301', 'math-240', 'econ-202'],
    scores: { midterm: 89, quiz1: 86, quiz2: 91 },
  },
  {
    id: 'st-05',
    name: 'Noor Hassan',
    email: 'noor.hassan@university.edu',
    year: 'Year 2',
    courseIds: ['bio-115', 'math-240'],
    scores: { midterm: 93, quiz1: 90, quiz2: 88 },
  },
  {
    id: 'st-06',
    name: 'Theo Martin',
    email: 'theo.martin@university.edu',
    year: 'Year 1',
    courseIds: ['cs-301', 'econ-202'],
    scores: { midterm: 72, quiz1: 79, quiz2: 83 },
  },
  {
    id: 'st-07',
    name: 'Priya Shah',
    email: 'priya.shah@university.edu',
    year: 'Year 3',
    courseIds: ['bio-115', 'econ-202'],
    scores: { midterm: 86, quiz1: 84, quiz2: 90 },
  },
  {
    id: 'st-08',
    name: 'Elliot Chen',
    email: 'elliot.chen@university.edu',
    year: 'Year 2',
    courseIds: ['cs-301', 'bio-115', 'math-240'],
    scores: { midterm: 81, quiz1: 88, quiz2: 82 },
  },
]

export const sampleEvents: SampleEvent[] = [
  {
    id: 'ev-1',
    day: 0,
    start: '09:00',
    end: '10:15',
    courseId: 'cs-301',
    kind: 'Lecture',
    room: 'Science Hall 204',
  },
  {
    id: 'ev-2',
    day: 0,
    start: '13:00',
    end: '14:00',
    courseId: 'bio-115',
    kind: 'Office hours',
    room: 'Life Sciences 110',
  },
  {
    id: 'ev-3',
    day: 1,
    start: '10:30',
    end: '11:45',
    courseId: 'math-240',
    kind: 'Lecture',
    room: 'Morrison 318',
  },
  {
    id: 'ev-4',
    day: 1,
    start: '14:00',
    end: '15:00',
    courseId: 'econ-202',
    kind: 'Student advising',
    room: 'West Hall 102',
  },
  {
    id: 'ev-5',
    day: 2,
    start: '09:00',
    end: '10:15',
    courseId: 'bio-115',
    kind: 'Seminar',
    room: 'Life Sciences 110',
  },
  {
    id: 'ev-6',
    day: 2,
    start: '12:30',
    end: '13:30',
    courseId: 'cs-301',
    kind: 'Office hours',
    room: 'Science Hall 204',
  },
  {
    id: 'ev-7',
    day: 3,
    start: '11:00',
    end: '12:15',
    courseId: 'econ-202',
    kind: 'Lecture',
    room: 'West Hall 102',
  },
  {
    id: 'ev-8',
    day: 4,
    start: '09:30',
    end: '10:45',
    courseId: 'math-240',
    kind: 'Review session',
    room: 'Morrison 318',
  },
]
