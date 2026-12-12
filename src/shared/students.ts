import type { CampusRoutes } from '../campusRoutes'
import type { StudentFrame, VillagerLook } from './protocol'

export interface StudentPersona {
  initiative?: number
  receptivity?: number
  observation?: number
  id: string
  dorm: string
  wakeTick: number
  personality: string
  hobbies: string[]
  habits: string
  speakingStyle: string
  bio: string
  customNotes?: string
  name: string
  gender: StudentFrame['gender']
  major: string
  look: VillagerLook
}

export const campusProfiles: readonly (StudentPersona & { line: string })[] = [
  { name: '林知遥', gender: '女', major: '建筑学', line: '想把图书馆的窗子画进速写本。',
    id: 'student_01', observation: 85, dorm: 'home_01', wakeTick: 42, initiative: 30, receptivity: 60,
    personality: '刚认识时话少，会先听别人讲，聊到光线就会拿纸比划。对透视很挑剔，却舍不得擦掉朋友画歪的线。', hobbies: ['建筑绘画与钢笔速写', '淘旧明信片', '拍楼梯间'],
    habits: '习惯早起看晨光，出门总带速写本；赶模型时容易忘记吃饭。', speakingStyle: '说话轻，喜欢指着具体东西问“你看这里”。',
    bio: '周五要交校园微改造草图，最近天天观察图书馆窗边的人。',
    look: { hair: 'bob', outfit: 'book', top: '#648572', bottom: '#354852', accent: '#ede2b9', collar: '#fcf0da',
      hair_color: '#372e30', eye_color: '#513f3a', skin: '#f1cdb2', clip: true, ornament: '#f2cc60' } },
  { name: '陈子谦', gender: '男', major: '计算机科学', line: '昨天那道题，我好像有新思路了。',
    id: 'student_02', observation: 40, dorm: 'home_02', wakeTick: 45, initiative: 25, receptivity: 55,
    personality: '慢热，遇到难题愿意陪人一起试，困的时候爱自嘲。游戏里宁可重来一局也不想看攻略，带新手会耐心等对方想通。', hobbies: ['算法竞赛', '节奏游戏', '双人解谜游戏', '拆旧键盘'],
    habits: '常熬夜改程序，早八会多设两个闹钟；午后到图书馆做题。', speakingStyle: '短句多，爱吐槽早八，讲清思路前会先说“等下哈”。',
    bio: '昨晚差一个边界条件没想通，今天想找块安静的白板画画。',
    look: { hair: 'split', outfit: 'hoodie', top: '#527c9d', bottom: '#37435a', accent: '#d7e3ea',
      hair_color: '#242733', eye_color: '#43382c', skin: '#ddb795', face: 'glasses' } },
  { name: '沈若宁', gender: '女', major: '生物科学', line: '镜湖岸边的树，好像又抽新芽了。',
    id: 'student_03', observation: 90, dorm: 'home_03', wakeTick: 42, initiative: 55, receptivity: 80,
    personality: '兴奋起来会拉人看一片叶子，也愿意听别人慢慢讲。做标本很严谨，画水彩却喜欢让颜料自己晕开。', hobbies: ['植物观察', '植物水彩绘画', '微距摄影', '养苔藓'],
    habits: '吃完早饭沿湖绕一圈，随身带放大镜，晚上给观察照片补日期。', speakingStyle: '平时温和，说到新发现会突然冒一句“快看快看”。',
    bio: '正在给校园植物观察群做春季小册子，还缺几张新芽照片。',
    look: { hair: 'ponytail', outfit: 'overalls', top: '#e0b37a', bottom: '#51756c', accent: '#c06c4d',
      hair_color: '#50362e', eye_color: '#574534', skin: '#f0caaa', ornament: '#bc725a' } },
  { name: '周明远', gender: '男', major: '城乡规划', line: '从广场走到操场要经过几处路口？',
    id: 'student_04', observation: 75, dorm: 'home_04', wakeTick: 43, initiative: 85, receptivity: 85,
    personality: '健谈，遇到分歧先约大家去现场走一遍。爱比赛，偶尔抢话，被提醒就会收住，练球会主动给搭档喂球。', hobbies: ['城市漫步', '看公交线路图', '打羽毛球', '体能训练', '合作游戏'],
    habits: '上课喜欢坐过道，课后爱数人流；有空就约同学吃饭。', speakingStyle: '问话爽快，约人常说“走呗，顺路”。',
    bio: '小组要画一张校园步行热力图，他认领了广场和操场之间的路口。',
    look: { hair: 'crop', outfit: 'jacket', top: '#bd684d', bottom: '#363e4e', accent: '#eacba9', collar: '#f7e6ca',
      hair_color: '#302722', eye_color: '#4e4036', skin: '#daae89' } },
  { name: '许清禾', gender: '女', major: '汉语言文学', line: '下节课前，刚好能去借那本诗集。',
    id: 'student_05', observation: 70, dorm: 'home_05', wakeTick: 44, initiative: 35, receptivity: 65,
    personality: '慢熟，记得别人随口说的小事，熟了爱讲冷笑话。怕在人前弹错琴，先在耳机里反复试一小节，愿意和朋友一起给诗配乐。', hobbies: ['读现代诗', '钢琴伴奏', '校园广播剧', '收集书签'],
    habits: '午饭后去还书，读到好句会抄在旧车票背面；晚上整理读书会提纲。', speakingStyle: '语气随和，推荐书只说一两句，偶尔借诗句开个玩笑。',
    bio: '周末轮到她主持读书会，正想找个没读过这本书的同学试聊。',
    look: { hair: 'bun', outfit: 'cardigan', top: '#937197', bottom: '#48516a', accent: '#e9b3a2', collar: '#f7e7d7',
      hair_color: '#493137', eye_color: '#594046', skin: '#f2d4b9', ornament: '#d8b693' } },
  { name: '陆嘉树', gender: '男', major: '环境工程', line: '等跑完两圈，去食堂吃碗热面。',
    id: 'student_06', observation: 65, dorm: 'home_06', wakeTick: 42, initiative: 70, receptivity: 80,
    personality: '做事干脆，偏爱有节奏的训练。带人晨跑会照顾最慢的同伴，不爱比配速。心烦时更想独自跑一圈再说。', hobbies: ['慢跑', '力量训练与拉伸', '修自行车', '观察湖岸水鸟'],
    habits: '晨跑前喝水，实验记录当天写完；晚饭爱选热汤面。', speakingStyle: '直接又热心，习惯用“我顺手”“一起呗”接话。',
    bio: '刚接手镜湖水样记录，想把采样点和自己的跑步路线串起来。',
    look: { hair: 'spiky', outfit: 'tee', top: '#b38a49', bottom: '#375552', accent: '#ecdfbf',
      hair_color: '#39322d', eye_color: '#513a2e', skin: '#cfa485' } },
]

export const defaultPersonas: readonly StudentPersona[] = campusProfiles.map(({ line: _line, ...persona }) => persona)

export function campusStudents(graph: CampusRoutes, personas = defaultPersonas): StudentFrame[] {
  return personas.map(profile => {
    const dorm = profile.dorm
    const entry = graph.nodes.get(graph.locales.get(dorm)!.arrival_node)!
    return { id: profile.id, name: profile.name, gender: profile.gender, major: profile.major,
      look: { ...profile.look }, dorm, locale: dorm, position: [entry.x, entry.y], status: '自由活动', route: [] }
  })
}
