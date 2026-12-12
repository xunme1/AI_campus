export type HobbyId = 'drawing' | 'piano' | 'gaming' | 'sport'

export const hobbyNames: Record<HobbyId, string> = {
  drawing: '绘画', piano: '钢琴', gaming: '游戏', sport: '运动',
}
export const hobbyEquipment: Record<HobbyId, string> = {
  drawing: '画架与绘板', piano: '电钢琴', gaming: '电竞桌', sport: '运动器具',
}
export const hobbySlots: Record<HobbyId, number> = { drawing: 4, piano: 3, gaming: 4, sport: 2 }
export const hobbyByDorm: Record<string, HobbyId> = {
  home_01: 'drawing', home_02: 'gaming', home_03: 'drawing',
  home_04: 'sport', home_05: 'piano', home_06: 'sport',
}
export const hobbyActions: Record<HobbyId, string> = {
  drawing: '画画', piano: '弹钢琴', gaming: '玩游戏', sport: '做体能训练',
}

const signals: [HobbyId, RegExp][] = [
  ['piano', /钢琴|琴键|键盘乐|琴谱|四手联弹|弹琴|练琴|合奏/],
  ['gaming', /游戏|电竞|开黑|组队闯关|联机|双人闯关|手柄|打两局|打几局|开一局|打一局/],
  ['drawing', /绘画|绘板|速写|画板|画架|画画|画一[幅张]|画两笔|水彩|素描|手绘|写生|插画|画笔/],
  ['sport', /健身|体能|运动|拉伸|跑步|慢跑|晨跑|羽毛球|篮球|哑铃|跳绳|力量训练|训练垫/],
]
export function hobbyFromText(text: string): HobbyId | undefined {
  return signals.find(([, re]) => re.test(text))?.[0]
}
export function interestsOf(persona: { hobbies: readonly string[] } | undefined): HobbyId[] {
  return [...new Set((persona?.hobbies ?? []).flatMap(item =>
    signals.filter(([, re]) => re.test(item)).map(([id]) => id)))]
}
export function hobbyAvailable(hobby: HobbyId, tick: number, slots: number) {
  // Quiet hours in a shared residence; headphones still leave key and equipment noise.
  const quiet = hobby === 'piano' || hobby === 'sport'
  return tick >= (quiet ? 48 : 42) && tick + slots <= (quiet ? 126 : 132)
}
