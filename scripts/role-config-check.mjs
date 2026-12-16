import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../bundle/index.js'

test('preserve the role route on unrelated edits and validate a replacement', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'symposium-role-config-'))
  const originalHome = process.env.DSH_HOME
  process.env.DSH_HOME = join(cwd, 'personal')
  t.after(async () => {
    if (originalHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = originalHome
    await rm(cwd, { recursive: true, force: true })
  })

  const roleDir = join(cwd, '.symposium', 'scenarios', 'audit', 'roles', 'reviewer')
  const file = join(roleDir, 'role.json')
  const route = { provider: 'old', model: 'review', reasoningEffort: 'high' }
  await mkdir(roleDir, { recursive: true })
  await writeFile(file, JSON.stringify({ id: 'reviewer', name: '评审员', route }))

  let tool
  const noOp = () => () => {}
  const lookedUp = []
  apply({
    effect: handler => handler(),
    on: noOp,
    systemPrompt: { section: noOp },
    commands: { register: noOp },
    tools: { register: entry => { if (entry.name === 'symposium_roles') tool = entry; return () => {} } },
    llm: {
      async resolveModelInfo(provider, model) {
        lookedUp.push(`${provider}/${model}`)
        if (provider !== 'new') throw new Error('Provider unavailable')
        const efforts = model === 'low-only' ? ['low'] : ['low', 'high']
        return { reasoning: { efforts: efforts.map(id => ({ id })) } }
      },
    },
  })
  const execute = (action, data = {}) => tool.execute({ action, scenario: 'audit', ...data }, { agent: { session: { header: { cwd } } } })
  const save = (fields) => execute('save', { role: { id: 'reviewer', ...fields } })
  const read = async () => JSON.parse(await readFile(file, 'utf8'))

  await execute('reorder', { ids: ['reviewer'] })
  assert.equal((await read()).order, 0)
  assert.deepEqual((await read()).route, route)
  await execute('set-enabled', { id: 'reviewer', enabled: false })
  assert.equal((await read()).enabled, false)
  assert.deepEqual((await read()).route, route)
  await save({ color: '#123456' })
  await save({ name: '评审员改名' })
  assert.equal((await read()).color, '#123456')
  assert.deepEqual((await read()).route, route)
  assert.deepEqual(lookedUp, [])

  await assert.rejects(save({ provider: 'new', model: { id: 'low-only' } }), /同时选择模型渠道和模型/)
  await assert.rejects(save({ provider: 'new', model: '' }), /同时选择模型渠道和模型/)
  await assert.rejects(save({ provider: 'offline', model: 'review' }), /Provider unavailable/)
  assert.deepEqual((await read()).route, route)

  await save({ route: { provider: 'new', model: 'both' } })
  assert.deepEqual((await read()).route, { ...route, provider: 'new', model: 'both' })
  await save({ provider: 'new', model: 'low-only', reasoningEffort: 'high' })
  assert.deepEqual((await read()).route, { provider: 'new', model: 'low-only' })
  await assert.rejects(save({ reasoningEffort: 'high' }), /不支持思考力度/)
  await save({ reasoningEffort: 'low' })
  assert.equal((await read()).route.reasoningEffort, 'low')
  await save({ reasoningEffort: '' })
  assert.deepEqual((await read()).route, { provider: 'new', model: 'low-only' })
  await save({ provider: '', model: '' })
  assert.equal((await read()).route, undefined)
})

test('choose a model ID and display the effective automatic effort', async () => {
  const source = await readFile(new URL('../bundle/client.js', import.meta.url), 'utf8')
  const start = source.indexOf('function RoutePicker(')
  const end = source.indexOf('function ColorPicker(', start)
  assert.ok(start >= 0 && end > start)
  const helpers = source.slice(start, end).replace(/\/\*\*(?:(?!\*\/)[\s\S])*$/, '')
  const h = (type, props, ...children) => ({ type, props, children })
  const { RoutePicker, RoleEditor, ReasoningPicker } = new Function('h', `
    const inputBase = {};
    const Field = 'field', TextInput = 'input', Section = 'section', TextArea = 'textarea', ColorPicker = 'color-picker';
    ${helpers}
    return { RoutePicker, RoleEditor, ReasoningPicker };
  `)(h)
  const routes = [{ id: 'new', name: '新渠道', models: [
    { id: 'new-model', efforts: ['low', 'high', 'max'] }, { id: 'low-only', efforts: ['low'] },
  ] }]
  let draft = { provider: '', model: '', reasoningEffort: 'high' }
  const change = next => { draft = next }
  const modelSection = RoleEditor({ routes, draft, onChange: change }).children[1]
  const picker = RoutePicker(modelSection.children[0].props)
  picker.children[0].children[0].props.onChange({ target: { value: 'new' } })
  assert.deepEqual(draft, { provider: 'new', model: 'new-model', reasoningEffort: 'high' })
  RoleEditor({ routes, draft, onChange: change }).children[1].children[0].props.onChange('new', 'low-only')
  assert.deepEqual(draft, { provider: 'new', model: 'low-only', reasoningEffort: '' })

  const selector = ReasoningPicker({ value: '', efforts: ['low', 'high', 'max'] }).children[0]
  assert.equal(selector.props.value, '')
  assert.equal(selector.children[0].props.value, '')
  assert.equal(selector.children[0].children[0], '默认（high）')
})
