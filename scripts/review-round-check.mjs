import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../bundle/index.js'

test('selected chair mode, formal round capacity, transcript and scene snapshots', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'symposium-review-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = join(cwd, 'personal')
  t.after(async () => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(cwd, { recursive: true, force: true })
  })

  const store = join(cwd, '.symposium')
  const scene = join(process.env.DSH_HOME, 'symposium', 'scenarios', 'review')
  const ref = join('skills', 'review', 'references', 'evidence.md')
  await mkdir(join(scene, 'roles'), { recursive: true })
  await mkdir(join(scene, 'skills', 'review', 'references'), { recursive: true })
  await mkdir(store)
  await writeFile(join(store, 'active.json'), JSON.stringify({ scenario: 'review' }))
  await writeFile(join(scene, 'scenario.json'), JSON.stringify({
    id: 'review', name: '独立评审', flow: { pattern: 'blind-then-open', advance: 'round' }, chairInstructions: join(scene, ref),
  }))
  await writeFile(join(scene, ref), '原始评审细则')
  for (const [order, id] of ['first', 'second', 'disabled'].entries()) {
    const dir = join(scene, 'roles', id)
    await mkdir(dir)
    await writeFile(join(dir, 'role.json'), JSON.stringify({
      id, name: id, order, enabled: id !== 'disabled', color: '#2563eb',
    }))
    await writeFile(join(dir, 'SKILL.md'), `细则：${join(scene, ref)}`)
  }

  const tools = new Map()
  const commands = new Map()
  const messages = []
  const progress = []
  const prompts = []
  const sections = []
  const listeners = new Map()
  let selected = 'standard'
  let busySlots = 7
  let active = 0
  let peak = 0
  apply({
    effect: callback => callback(),
    on: (event, handler) => { listeners.set(event, handler); return () => {} },
    agentPresets: { presetForSession: () => selected },
    systemPrompt: { section: value => { sections.push(value); return () => {} } },
    commands: { register: command => { commands.set(command.name, command); return () => {} } },
    tools: { register: tool => { tools.set(tool.name, tool); return () => {} } },
    subagents: {
      capacityOf: () => ({ running: busySlots + active, limit: 8 }),
      startActivation: async ({ prompt, parent }) => {
        let deniedTools
        let guard
        listeners.get('agent/created')({
          agent: {
            session: { header: { origin: 'subagent', parentSession: parent.session.header.id } },
            ctx: { tools: {
              restrict: filter => { deniedTools = filter.deny; return () => {} },
              guard: callback => { guard = callback; return () => {} },
            } },
          },
        })
        assert.ok(deniedTools.includes('write'))
        assert.ok(deniedTools.includes('send_message'))
        assert.match(guard({ name: 'write' }), /调研档/)
        assert.match(guard({ name: 'send_message' }), /调研档/)
        assert.equal(guard({ name: 'read' }), undefined)
        prompts.push(prompt[0].text)
        peak = Math.max(peak, ++active)
        return {
          result: Promise.resolve({ output: [{ type: 'text', text: '正式评审意见' }] }),
          dispose: async () => { active-- },
        }
      },
    },
  })

  const session = { header: { id: 'root', cwd, agentPreset: 'standard' } }
  const exec = { agent: { session, inject: message => {
    if (message.source.kind === 'symposium/progress') progress.push(message.source.progress)
    else messages.push(message)
  } }, signal: new AbortController().signal }
  const chair = sections.find(section => section.name === 'symposium:chair')
  const configure = commands.get('symposium-roles').handler
  const configRequest = { agent: exec.agent, rawInput: '{"action":"list"}' }
  assert.equal(chair.text({ session }), '')
  assert.deepEqual(await configure(configRequest), { kind: 'error', text: '会饮配置仅在会饮模式下可用。' })
  selected = 'symposium'
  const config = await configure(configRequest)
  assert.equal(config.kind, 'success')
  assert.equal(JSON.parse(config.text).scenario, 'review')
  assert.match(chair.text({ session }), /先调用 symposium_roster/)
  assert.match(chair.text({ session }), /正式发言使用 symposium_round/)
  assert.match(chair.text({ session }), /每次 symposium_round 返回后[\s\S]*最后一列为「会长意见」[\s\S]*在表后用「整体拍板」/)
  assert.equal(chair.text({ session: { header: { origin: 'subagent' } } }), '')

  const roster = await tools.get('symposium_roster').execute({}, exec)
  assert.equal(roster.scenario, 'review')
  assert.equal(roster.scenarioDir, scene)
  assert.equal(roster.flow.pattern, 'blind-then-open')
  assert.equal(roster.roles.find(role => role.id === 'disabled').enabled, false)

  const round = tools.get('symposium_round')
  const completed = await round.execute({ agenda: '同题', round: 1 }, exec)
  assert.deepEqual(completed.spoken, ['first', 'second'])
  assert.equal(peak, 1)
  assert.equal(prompts.length, 2)
  assert.ok(prompts.every(prompt => prompt.includes('本轮你看不到他人发言')))
  assert.deepEqual(messages.map(({ source }) => source.kind), ['symposium/round', 'symposium/speech', 'symposium/speech', 'symposium/round'])
  assert.equal(messages[0].source.roundPhase, 'start')
  assert.match(messages[0].content[0].text, /第 1 轮开始 · 分批独立发言（首批 1 席） · 盲审\n邀请 2 席 · first · second/)
  assert.equal(messages[1].source.color, '#2563eb')
  assert.match(messages.at(-1).content[0].text, /第 1 轮结束.*2\/2 发言/)

  await assert.rejects(round.execute({ roles: ['first', 'typo'] }, exec), /本场景没有这些角色：typo/)
  assert.equal(prompts.length, 2)
  const named = await round.execute({ roles: ['second', 'second'] }, exec)
  assert.deepEqual(named.spoken, ['second'])
  assert.equal(prompts.length, 3)

  busySlots = 8
  const full = await round.execute({ agenda: '同题' }, exec)
  assert.deepEqual(full.spoken, [])
  assert.equal(full.absences.length, 2)
  assert.match(round.output.render({}, full)[0].text, /0\/2 发言[\s\S]*名额已满/)
  assert.equal(prompts.length, 3)
  assert.match(messages.at(-4).content[0].text, /暂未派发（名额已满）/)

  busySlots = 0
  await round.execute({ agenda: '同题', round: 1 }, exec)
  assert.match(messages.at(-4).content[0].text, /并行 · 盲审\n邀请 2 席 · first · second/)
  assert.equal(peak, 2)
  assert.ok(prompts.slice(-2).every(prompt => !prompt.includes('正式评审意见')))
  const blindProgress = progress.filter(update => update.id === progress.at(-1).id)
  assert.ok(blindProgress.every(update => !update.currentSpeaker))
  assert.deepEqual(blindProgress.map(update => update.returned), [0, 1, 2, 2])

  peak = 0
  const followUps = [{ round: 1, itemId: '02', question: '复核条件差异', reference: '第 1 轮会长表' }]
  await assert.rejects(round.execute({ round: 1, followUps }, exec), /独立盲审不能带入前轮意见/)
  await round.execute({ agenda: '同题', round: 2, followUps }, exec)
  assert.match(messages.at(-4).content[0].text, /串行 · 本轮前文可见\n邀请 2 席 · first → second/)
  assert.match(messages.at(-4).content[0].text, /复核 · 第 1 轮 02/)
  assert.ok(prompts.slice(-2).every(prompt => /第 1 轮 · 02：复核条件差异（出处：第 1 轮会长表）/.test(prompt)))
  const serialProgress = progress.filter(update => update.id === progress.at(-1).id)
  assert.deepEqual(serialProgress.map(update => update.currentSpeaker).filter(Boolean), ['first', 'second'])
  assert.equal(serialProgress.at(-1).done, true)
  assert.equal(peak, 1)
  assert.doesNotMatch(prompts.at(-2), /正式评审意见/)
  assert.match(prompts.at(-1), /正式评审意见/)
  assert.deepEqual(messages.slice(-3, -1).map(message => message.source.roleId), ['first', 'second'])

  const snapshot = await tools.get('symposium_roles').execute({
    action: 'copy-scenario', id: 'review', newId: 'snapshot',
  }, exec)
  const definition = JSON.parse(await readFile(join(snapshot.dir, 'scenario.json'), 'utf8'))
  assert.equal(definition.chairInstructions, join(snapshot.dir, ref))
  assert.equal(await readFile(join(snapshot.dir, 'roles', 'first', 'SKILL.md'), 'utf8'), `细则：${join(snapshot.dir, ref)}`)
  await writeFile(join(scene, ref), '原场景已修改')
  assert.equal(await readFile(join(snapshot.dir, ref), 'utf8'), '原始评审细则')
})
