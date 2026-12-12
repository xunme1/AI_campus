import { weekday } from '../shared/activities'
import { hobbyActions, hobbyByDorm, hobbyEquipment, hobbyNames, hobbySlots, interestsOf, type HobbyId } from '../shared/hobbies'
import { coursesForDay, enrolledMajor, TIMETABLE_VERSION, type CampusCourse } from '../shared/timetable'
import { SLOT_MINUTES, type ScheduleStep, type StudentKernelSnapshot, type WorldMeta } from '../shared/simContracts'
import { element, tickTime } from './controls'

export function timetableEntry(meta: WorldMeta, student: StudentKernelSnapshot, step: ScheduleStep) {
  if (meta.timetableVersion !== TIMETABLE_VERSION) return
  if (step.eventId === 'attend_class') {
    const courses = coursesForDay(meta.day, [student]).filter(c =>
      c.locale === step.locale && c.startTick < step.endTick && step.startTick < c.endTick)
    return courses.map(c => c.courseName + ' · ' + c.room).join(' / ') || undefined
  }
  if (step.eventId === 'practice_hobby' || step.eventId === 'hobby_together') {
    const kind = step.args.hobby
    if (typeof kind === 'string' && Object.hasOwn(hobbyNames, kind)) {
      return (step.eventId === 'hobby_together' ? '一起' : '') + hobbyActions[kind as HobbyId]
    }
  }
}

function currentClassStatus(course: CampusCourse, meta: WorldMeta, student: StudentKernelSnapshot) {
  const active = student.schedule[student.activeStepIndex]
  return active?.eventId === 'attend_class' && active.startTick <= meta.tickInDay &&
    meta.tickInDay < active.endTick && student.locale === course.locale ? '上课中' : '已开课'
}

function courseCard(course: CampusCourse, day: number, meta: WorldMeta, student: StudentKernelSnapshot) {
  const card = document.createElement('div')
  card.className = 'course-card'
  card.title = course.topic
  const time = document.createElement('div')
  time.className = 'course-time'
  time.textContent = tickTime(course.startTick) + '–' + tickTime(course.endTick)
  const title = document.createElement('strong')
  title.textContent = course.courseName
  const info = document.createElement('span')
  info.textContent = course.room + ' · ' + course.instructor
  card.append(time, title, info)
  if (day < meta.day || (day === meta.day && course.endTick <= meta.tickInDay)) {
    card.classList.add('past')
  } else if (day === meta.day && course.startTick <= meta.tickInDay) {
    card.setAttribute('aria-current', 'time')
    const label = document.createElement('b')
    label.textContent = currentClassStatus(course, meta, student)
    time.append(label)
  }
  return card
}

export function parseHobbies(value: string) {
  return value.split(/[、，,\n]/).map(s => s.trim()).filter(Boolean)
}

/** This preview reads the unsaved field, while the timetable always shows the saved profile. */
export function hobbyPreview(value: string) {
  const hobbies = parseHobbies(value)
  const available = interestsOf({ hobbies }).map(id => hobbyNames[id]).join('、')
  element('hobby-preview').textContent = available ? '可一起体验的爱好 · ' + available :
    '可填写绘画、钢琴、游戏或运动，也可以保留其他爱好。'
}

/** Viewing another student's week does not move the camera or change the selected student. */
export function timetableHandbook(signal: AbortSignal, locales: Map<string, string>) {
  const open = element<HTMLButtonElement>('open-timetable')
  const dialog = element<HTMLDialogElement>('timetable-dialog')
  const roster = element('timetable-students')
  const days = element('timetable-days')
  let meta: WorldMeta | undefined
  let peers: readonly StudentKernelSnapshot[] = []
  let selected = '', viewing = '', rosterKey = ''

  function draw() {
    const student = peers.find(p => p.id === viewing)
    if (!student || !meta) return
    const { day, tickInDay } = meta
    const monday = day - (day - 1) % 7
    const key = JSON.stringify(peers.map(p => [p.id, p.name]))
    if (rosterKey !== key) {
      rosterKey = key
      roster.replaceChildren(...peers.map(p => {
        const button = document.createElement('button')
        button.type = 'button'
        button.dataset.peer = p.id
        button.textContent = p.name
        return button
      }))
    }
    for (const button of roster.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.peer === viewing))
    }
    element('timetable-clock').textContent = `第 ${Math.ceil(day / 7)} 周 · 今天${weekday(day)}  ${tickTime(tickInDay)}`
    let total = 0, minutes = 0
    const rows = []
    for (let date = monday; date < monday + 7; date++) {
      const courses = coursesForDay(date, [student])
      const row = document.createElement('li')
      const label = document.createElement('strong')
      label.textContent = weekday(date)
      if (day === date) row.setAttribute('aria-current', 'date')
      row.append(label)
      for (const c of courses) {
        total++
        minutes += (c.endTick - c.startTick) * SLOT_MINUTES
        row.append(courseCard(c, date, meta, student))
      }
      if (!courses.length) {
        const off = document.createElement('span')
        off.textContent = '全天无课'
        row.append(off)
      }
      rows.push(row)
    }
    days.replaceChildren(...rows)
    const duration = Math.floor(minutes / 60) + ' 小时' + (minutes % 60 ? ' ' + minutes % 60 + ' 分' : '')
    const major = enrolledMajor(student)
    element('timetable-summary').textContent = [major === student.major ? major : '沿用' + major + '课表', `本周 ${total} 堂课`, duration].join(' · ')
    element('timetable-hobbies').textContent = student.persona?.hobbies.join('、') || '暂无记录'
    const hobby = hobbyByDorm[student.dorm]
    const room = locales.get(student.dorm) ?? '宿舍'
    element('timetable-equipment').textContent = hobby
      ? `${room} · ${hobbyEquipment[hobby]} · ${hobbyActions[hobby]}约 ${hobbySlots[hobby] * SLOT_MINUTES} 分钟` : ''
  }

  open.addEventListener('click', () => {
    viewing = selected
    draw()
    dialog.showModal()
    days.scrollTop = 0
  }, { signal })
  element('close-timetable').addEventListener('click', () => dialog.close(), { signal })
  roster.addEventListener('click', event => {
    const id = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-peer]')?.dataset.peer
    if (!id) return
    viewing = id
    draw()
  }, { signal })

  return (next: WorldMeta | undefined, student: StudentKernelSnapshot | undefined, students: readonly StudentKernelSnapshot[]) => {
    // Older recordings have no reliable source for future courses or equipment.
    open.hidden = next?.timetableVersion !== TIMETABLE_VERSION || !student
    if (!student || !next || open.hidden) {
      if (dialog.open) dialog.close()
      return
    }
    meta = next
    peers = students
    selected = student.id
    const courses = coursesForDay(next.day, [student])
    const upcoming = courses.find(c => c.endTick > next.tickInDay)
    const label = upcoming
      ? (upcoming.startTick > next.tickInDay ? '下节 ' + tickTime(upcoming.startTick) :
        currentClassStatus(upcoming, next, student)) + ' · ' + upcoming.courseName
      : courses.length ? '今日课程已结束' : '今天没有课'
    element('next-course').textContent = label
    open.title = label + (upcoming ? ' · ' + upcoming.room : '')
    if (dialog.open) draw()
  }
}
