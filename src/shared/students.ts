import type { CampusRoutes } from '../campusRoutes'
import type { StudentFrame, VillagerLook } from './protocol'

interface Profile {
  name: string
  gender: StudentFrame['gender']
  major: string
  line: string
  look: VillagerLook
}

export const campusProfiles: readonly Profile[] = [
  { name: '林知遥', gender: '女', major: '建筑学', line: '想把图书馆的窗子画进速写本。',
    look: { hair: 'bob', outfit: 'book', top: '#648572', bottom: '#354852', accent: '#ede2b9', collar: '#fcf0da',
      hair_color: '#372e30', eye_color: '#513f3a', skin: '#f1cdb2', clip: true, ornament: '#f2cc60' } },
  { name: '陈子谦', gender: '男', major: '计算机科学', line: '昨天那道题，我好像有新思路了。',
    look: { hair: 'split', outfit: 'hoodie', top: '#527c9d', bottom: '#37435a', accent: '#d7e3ea',
      hair_color: '#242733', eye_color: '#43382c', skin: '#ddb795', face: 'glasses' } },
  { name: '沈若宁', gender: '女', major: '生物科学', line: '镜湖岸边的树，好像又抽新芽了。',
    look: { hair: 'ponytail', outfit: 'overalls', top: '#e0b37a', bottom: '#51756c', accent: '#c06c4d',
      hair_color: '#50362e', eye_color: '#574534', skin: '#f0caaa', ornament: '#bc725a' } },
  { name: '周明远', gender: '男', major: '城乡规划', line: '从广场走到操场要经过几处路口？',
    look: { hair: 'crop', outfit: 'jacket', top: '#bd684d', bottom: '#363e4e', accent: '#eacba9', collar: '#f7e6ca',
      hair_color: '#302722', eye_color: '#4e4036', skin: '#daae89' } },
  { name: '许清禾', gender: '女', major: '汉语言文学', line: '下节课前，刚好能去借那本诗集。',
    look: { hair: 'bun', outfit: 'cardigan', top: '#937197', bottom: '#48516a', accent: '#e9b3a2', collar: '#f7e7d7',
      hair_color: '#493137', eye_color: '#594046', skin: '#f2d4b9', ornament: '#d8b693' } },
  { name: '陆嘉树', gender: '男', major: '环境工程', line: '等跑完两圈，去食堂吃碗热面。',
    look: { hair: 'spiky', outfit: 'tee', top: '#b38a49', bottom: '#375552', accent: '#ecdfbf',
      hair_color: '#39322d', eye_color: '#513a2e', skin: '#cfa485' } },
]

export function campusStudents(graph: CampusRoutes): StudentFrame[] {
  return campusProfiles.map((profile, i) => {
    const ordinal = String(i + 1).padStart(2, '0')
    const dorm = 'home_' + ordinal
    const entry = graph.nodes.get(graph.locales.get(dorm)!.arrival_node)!
    return { id: 'student_' + ordinal, name: profile.name, gender: profile.gender, major: profile.major,
      look: { ...profile.look }, dorm, locale: dorm, position: [entry.x, entry.y], status: '自由活动', route: [] }
  })
}
