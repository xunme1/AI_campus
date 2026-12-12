import { defaultPersonas } from './students'

export const TIMETABLE_VERSION = 1
export interface CampusCourse {
  id: string
  courseName: string
  topic: string
  instructor: string
  startTick: number
  endTick: number
  locale: 'indoor_teaching_building'
  room: string
  targetStudentIds: string[]
}

type Subject = readonly [name: string, topic: string, instructor: string]
const seminars: Subject[][] = [
  [
    ['建筑设计基础', '图书馆窗洞的采光剖面', '方砚'],
    ['建筑制图', '用剖面标出楼梯的净高', '何渝'],
    ['建筑史', '从院落看空间的开合', '徐墨'],
    ['材料与构造', '木构件之间的连接方式', '贺安'],
    ['建筑设计评图', '如何表达改造前后的采光差异', '方砚'],
  ], [
    ['数据结构', '用队列找到最短换乘路线', '钟昊'],
    ['离散数学', '用图描述教室之间的连通性', '叶岚'],
    ['算法设计', '最短路径的边界条件', '林海'],
    ['计算机网络', '请求如何穿过路由器', '袁帆'],
    ['程序设计实验', '给空队列和环路写测试', '钟昊'],
  ], [
    ['植物形态学', '辨认镜湖岸边的单叶与复叶', '罗苇'],
    ['细胞生物学', '显微镜下的叶绿体', '黄蕴'],
    ['植物分类学', '用叶脉与芽序制作检索表', '何林'],
    ['生态学', '比较林缘和林下的光照', '贺春'],
    ['生物绘图实验', '给植物图版标注比例尺', '罗苇'],
  ], [
    ['城市调查方法', '广场人流的十分钟抽样', '金珊'],
    ['城市地理学', '街区尺度与人的步行距离', '钱颖'],
    ['交通规划', '比较高峰和非高峰的客流', '朱晓'],
    ['地理信息系统', '从散点样本绘制热力图', '季明'],
    ['规划设计实践', '校门口慢行空间的改造建议', '金珊'],
  ], [
    ['中国现代文学', '现代诗里的日常口语', '叶嘉'],
    ['古代汉语', '用上下文辨别词义', '梁沐'],
    ['文学理论', '叙述者和作者的区别', '陶文'],
    ['写作工作坊', '对话中的停顿与潜台词', '林月'],
    ['作品研读', '从重音和停连理解一首诗', '叶嘉'],
  ], [
    ['环境监测', '校准水样的溶解氧读数', '宋澄'],
    ['水污染控制', '湖水富营养化的常见指标', '曹泽'],
    ['环境化学', '水样采集与保存条件', '陆林'],
    ['流体力学', '水体流速和采样点选择', '周青'],
    ['环境工程实验', '比较上游与下游的监测结果', '宋澄'],
  ],
]

// Each entry is one teaching block. A room is a class group within the existing teaching building.
type Enrollment = { id: string; major?: string }
// The handbook accepts free text. A known major transfers the student to its
// cohort. An unrecognised label keeps their original course registration.
export function enrolledMajor(student: Enrollment) {
  return defaultPersonas.find(p => p.major === student.major?.trim())?.major ??
    defaultPersonas.find(p => p.id === student.id)?.major
}

export function coursesForDay(day: number, roster: readonly Enrollment[] = defaultPersonas): CampusCourse[] {
  const weekday = (day - 1) % 7
  if (!Number.isInteger(day) || day < 1 || weekday > 4) return []
  const courses: CampusCourse[] = []
  const groups = roster.map(student => {
    const major = enrolledMajor(student)
    return { id: student.id, track: defaultPersonas.findIndex(p => p.major === major) + 1 }
  })
  function session(id: string, subject: Subject, room: string, startTick: number, length: number, group: number[]) {
    const [courseName, topic, instructor] = subject
    const targetStudentIds = groups.filter(p => group.includes(p.track)).map(p => p.id)
    if (targetStudentIds.length) courses.push({ id, courseName, topic, instructor, room, startTick, endTick: startTick + length,
      locale: 'indoor_teaching_building', targetStudentIds })
  }
  if (weekday === 0) session('campus-fieldwork', ['校园田野笔记', '把观察和推测分开写', '杜新'],
    '阶梯教室', 54, 6, [1, 2, 3, 4, 5, 6])
  const starts = [
    [78, 84, 78, 84, 81, 90], [54, 57, 51, 59, 54, 51], [84, 90, 78, 81, 90, 78],
    [60, 54, 57, 51, 60, 54], [54, 60, 54, 57, 51, 57],
  ][weekday]
  for (const [i, subjects] of seminars.entries()) {
    session(weekday === 0 ? 'seminar-' + (i + 1) : 'major-' + (i + 1) + '-' + weekday,
      subjects[weekday], String(201 + i) + ' 室', starts[i], weekday === 4 ? 9 : 8, [i + 1])
  }
  if (weekday === 1) {
    session('math', ['高等数学', '用积分估算不规则面积', '于平'], '301 室', 80, 9, [1, 2, 6])
    session('writing', ['学术写作', '记录材料来源与引文', '林晴'], '302 室', 90, 8, [3, 4, 5])
  }
  if (weekday === 2) {
    session('visual', ['视觉与叙事', '同一场景的图像与文字表达', '施雨'], '301 室', 57, 8, [1, 3, 5])
    session('methods', ['数据分析', '抽样误差与异常数据', '江宏'], '302 室', 54, 9, [2, 4, 6])
  }
  if (weekday === 3) {
    session('english-a', ['大学英语', '向访客介绍一条校内路线', '汤琳'], '301 室', 81, 8, [1, 4, 5])
    session('english-b', ['大学英语', '用英语说明实验步骤', '汤琳'], '301 室', 91, 8, [2, 3, 6])
  }
  return courses.sort((a, b) => a.startTick - b.startTick)
}
