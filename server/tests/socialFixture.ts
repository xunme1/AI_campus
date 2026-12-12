import type { CampusSimulationEngine } from '../engine'

/** The long conversations and invitation tests start with friends who have talked about lunch. */
export async function familiarPair(engine: CampusSimulationEngine) {
  const [a, b] = engine.students
  for (const [s, peer] of [[a, b], [b, a]]) {
    await engine.updatePersona(s.id, { initiative: 100, receptivity: 100 })
    for (const tick of [8, 20, 32]) {
      const row = engine.memory.recordDialogue(s.id, { day: 1, tick, locale: 'indoor_dining_hall', peerIds: [peer.id],
        topic: '食堂午饭', summary: '聊起食堂的午饭。', lines: [a.name + '：午饭在食堂吃吗？', b.name + '：嗯。'] })
      engine.relationships.updateRelationship(s.id, peer.id, { day: 1, familiarity: 80 }, 'social', row.id)
    }
  }
}
