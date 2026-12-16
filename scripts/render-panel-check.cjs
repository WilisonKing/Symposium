// Headless render check for the Symposium panel.
//
// The stub mimics React closely enough to catch the failures that actually bit us:
// hook-order violations would throw, and the assertions below pin what each of the panel's
// three views must contain.
const fs = require('node:fs')
const path = require('node:path')
const source = fs.readFileSync(path.join(__dirname, '..', 'bundle', 'client.js'), 'utf8')

let hookStore = []
let hookIndex = 0
let effectQueue = []

function shallowEqual(a, b) {
  if (a === b) return true
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  return a.every((value, index) => Object.is(value, b[index]))
}

const fakeReact = {
  useId: () => 'test-chair',
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState(initial) {
    const slot = hookIndex++
    if (!(slot in hookStore)) hookStore[slot] = initial
    return [hookStore[slot], (next) => {
      hookStore[slot] = typeof next === 'function' ? next(hookStore[slot]) : next
    }]
  },
  useRef(initial) {
    const slot = hookIndex++
    if (!(slot in hookStore)) hookStore[slot] = { current: initial }
    return hookStore[slot]
  },
  useEffect(fn, deps) {
    const slot = hookIndex++
    const previous = hookStore[slot]
    if (previous === undefined || deps === undefined || !shallowEqual(previous, deps)) {
      hookStore[slot] = deps
      effectQueue.push(fn)
    }
  },
  useCallback(fn, deps) {
    const slot = hookIndex++
    const previous = hookStore[slot]
    if (previous === undefined || deps === undefined || !shallowEqual(previous.deps, deps)) {
      hookStore[slot] = { fn, deps }
    }
    return hookStore[slot].fn
  },
  useMemo(fn) { return fn() },
}

const requireStub = (name) => {
  if (name === 'react') return fakeReact
  throw new Error('unexpected require: ' + name)
}

let captured
globalThis.window = { __ModuleLoader__: { load: (spec) => { captured = spec } } }
new Function('window', source)(globalThis.window)
const mod = captured.factory(requireStub)

const registered = []
const tabTypes = []
const eventDefinitions = []
const fakeCtx = {
  effect: (fn) => { fn(); return () => {} },
  uiConversation: { events: { register: (definition) => { eventDefinitions.push(definition) } } },
  sidebarRightTabs: { register: (type) => { tabTypes.push(type); return () => {} } },
  sidebarRight: { openTab: () => {} },
  slots: {
    inject: (_name, cb) => { cb() },
    register: (opts, component) => { registered.push({ opts, component }); return () => {} },
  },
  remote: {
    commands: { execute: async () => ({ ok: true, value: { result: { kind: 'success', text: '{}' } } }) },
  },
}
mod.apply(fakeCtx)

const scenarios = [
  { id: 'code-review', name: '代码质量审核', description: '审我的改动', chairInstructions: '先跑 lint', source: 'project', roleCount: 1 },
  { id: 'default', name: '默认场景', description: '', chairInstructions: '', source: 'project', roleCount: 4 },
]
const symposium = {
  call: async (payload) => {
    if (payload.action === 'scenarios') return { scenarios, active: 'code-review', diagnostics: [] }
    if (payload.action === 'list') {
      return {
        scenario: 'code-review', scenarioName: '代码质量审核',
        chairInstructions: '先跑 lint',
        flow: { pattern: 'blind-then-open', advance: 'chair' },
        active: 'code-review', roots: [], diagnostics: [],
        roles: [{ id: 'r1', name: '评审员一', title: '可维护性', stance: '看不懂就是错的', source: 'project', provider: 'uaiapi', model: 'm1', hasSkill: true }],
      }
    }
    if (payload.action === 'config') return { parallelLimit: 3 }
    if (payload.action === 'routes') return { providers: [{ id: 'uaiapi', name: '火山', models: [{ id: 'm1', efforts: ['low', 'medium', 'high'] }, { id: 'm2', efforts: [] }] }] }
    if (payload.action === 'read') {
      return { id: 'r1', name: '评审员一', title: '', stance: '', persona: '', provider: 'uaiapi', model: 'm1', tools: 'research', source: 'project', skill: '' }
    }
    return {}
  },
}

const panel = registered.find(entry => entry.opts.name === 'sidebar.right.pane.tab')
const injected = panel.opts.inject('sess-1')
const baseProps = {
  ...injected,
  symposium,
  useProjection: (key) => (key === 'agentPreset' ? 'symposium' : key === 'modelSelection'
    ? { pending: { provider: 'uaiapi', model: 'deepseek-v4-1-flash' }, lastUsed: null }
    : undefined),
}

// Renders the registered body down to text. The registered component is a thin wrapper
// around the error boundary, so the panel component itself only runs while the tree is
// walked — effects are collected there and run afterwards, like React would.
function renderText(props = baseProps) {
  hookIndex = 0
  effectQueue = []
  const text = textOf(panel.component(props))
  for (const fn of effectQueue) fn()
  return text
}

function textOf(element) {
  if (element === null || element === undefined || element === false) return ''
  if (typeof element === 'string' || typeof element === 'number') return String(element)
  if (Array.isArray(element)) return element.map(textOf).join(' ')
  if (typeof element !== 'object') return ''
  if (typeof element.type === 'function') {
    return textOf(element.type({ ...(element.props || {}), children: element.children }))
  }
  if (element.children) return textOf(element.children)
  return ''
}

const settle = () => new Promise(resolve => setTimeout(resolve, 25))

/**
 * Click every button whose visible text matches, the way a user would.
 *
 * A handler that was deleted during an edit throws a ReferenceError inside the click
 * callback: React never sees it, the error boundary never catches it, and the panel simply
 * does nothing. Only actually invoking the callback exposes that, so the check does.
 */
async function click(label, which = 0) {
  // Expand function components first: the registered body is a wrapper, so the real
  // buttons only exist after calling the components down the tree.
  hookIndex = 0
  effectQueue = []
  const expand = (element) => {
    if (element === null || element === undefined) return element
    if (Array.isArray(element)) return element.map(expand)
    if (typeof element !== 'object') return element
    if (typeof element.type === 'function') {
      return expand(element.type({ ...(element.props || {}), children: element.children }))
    }
    return { ...element, children: (element.children || []).map(expand) }
  }
  const tree = expand(panel.component(baseProps))
  if (process.env.DEBUG_PANEL) {
    console.log('hookStore[2] (active)=' + JSON.stringify(hookStore[2]))
    console.log('hookStore[3] (openScene)=' + JSON.stringify(hookStore[3]))
    console.log('hookStore[4] (list)=' + JSON.stringify(hookStore[4] && hookStore[4].roles && hookStore[4].roles.length))
    console.log('hookStore[5] (draft)=' + JSON.stringify(hookStore[5] === null ? null : 'object'))
  }
  const hits = []
  const visit = (element) => {
    if (element === null || element === undefined) return
    if (Array.isArray(element)) { element.forEach(visit); return }
    if (typeof element !== 'object') return
    const props = element.props || {}
    const children = element.children || []
    // Children may be nested arrays; the visible label is the flattened text.
    if (typeof props.onClick === 'function' && textOf(children).trim() === label) hits.push(props)
    visit(children)
  }
  visit(tree)
  if (hits.length === 0) {
    const labels = []
    const collect = (element) => {
      if (element === null || element === undefined) return
      if (Array.isArray(element)) { element.forEach(collect); return }
      if (typeof element !== 'object') return
      const props = element.props || {}
      if (typeof props.onClick === 'function') labels.push(textOf(element.children).trim() || '(icon)')
      collect(element.children)
    }
    collect(tree)
    throw new Error(`no clickable "${label}"; available: ${JSON.stringify(labels)}`)
  }
  // Flow and chair cards carry the same label; `which` picks the intended one.
  const target = which < 0 ? hits[hits.length - 1] : hits[which]
  target.onClick()
  await settle()
}

;(async () => {
  const roundDefinition = eventDefinitions.find(definition => definition.kind === 'symposium-speech')
  const roundView = registered.find(entry => entry.opts.key === roundDefinition.kind)
  const roundEvent = (text, roundPhase) => ({
    type: 'user/message', seq: 1,
    data: { id: 'round', source: { kind: 'symposium/round', round: 1, roundPhase }, content: [{ type: 'text', text }] },
  })
  const renderRound = event => {
    if (!roundDefinition.match(event)?.exclusive) throw new Error('round event is not claimed by the chat renderer')
    const data = roundDefinition.start({}, { event })
    return roundView.component({ node: { data } })
  }
  const start = renderRound(roundEvent('第 1 轮开始 · 并行 · 盲审\n邀请 2 席 · 甲 · 乙', 'start'))
  if (textOf(start.children[0]) !== '第 1 轮开始 · 并行 · 盲审'
      || textOf(start.children[1]) !== '邀请 2 席 · 甲 · 乙') throw new Error('round header and seats must render on separate lines')
  const oldEnd = renderRound(roundEvent('第 1 轮结束 · 盲审 · 2/2 发言'))
  if (!textOf(oldEnd).includes('第 1 轮结束 · 盲审 · 2/2 发言')) throw new Error('legacy round footer is missing')
  console.log('ROUND-HEADER / LEGACY-FOOTER ok')

  const roleRow = roundView.component({ node: { data: { roleName: '评审员甲', text: '本轮意见', color: '#2563eb' } } })
  if (textOf(roleRow.children[0]) !== '甲' || roleRow.children[1].children[1].props.style.borderRadius === undefined) {
    throw new Error('role avatar or speech bubble is missing')
  }
  const progressDefinition = eventDefinitions.find(definition => definition.kind === 'symposium-round-progress')
  const progressView = registered.find(entry => entry.opts.key === progressDefinition.kind)
  const progressEvent = (returned, done) => ({ type: 'agent/inbox/spliced', seq: returned + 2, data: { inserted: [{
    source: { kind: 'symposium/progress', progress: { id: 'test', round: 1, returned, settled: returned, total: 2, mode: '盲审', done } },
  }] } })
  const progressStart = progressEvent(1, false)
  const progressContext = { key: 'progress', id: 'test', state: progressDefinition.start({}, { event: progressStart }) }
  const node = progressDefinition.buildViewNode(progressContext)
  const running = selector => selector({ running: true })
  if (!textOf(progressView.component({ ...baseProps, node, useSession: running })).includes('已返回 1/2')) {
    throw new Error('live progress is missing')
  }
  const progressEnd = progressDefinition.update(progressContext, { event: progressEvent(2, true) })
  if (progressDefinition.buildViewNode({ ...progressContext, state: progressEnd }).visibility !== 'hidden') {
    throw new Error('finished progress is visible')
  }
  const chairStyle = registered.find(entry => entry.opts.id === 'symposium-chair-style')
  const previousCss = globalThis.CSS
  globalThis.CSS = { escape: value => value }
  try {
    const useChat = selector => selector({
      locations: { getTurn: () => ['opening', 'closing'] },
      nodes: new Map([
        ['opening', { kind: 'assistant-step', data: { finalNode: { seq: 2 } } }],
        ['closing', { kind: 'assistant-step', data: { finalNode: { seq: 8 } } }],
      ]),
    })
    const style = textOf(chairStyle.component({ ...baseProps, turn: { turn: 1 }, seq: 8, useChat }))
    if (!style.includes("content:'会'") || !style.includes('[data-chat-node-key="closing"]') || style.includes('opening')) {
      throw new Error('chair card must decorate only the closing reply')
    }
  } finally {
    globalThis.CSS = previousCss
  }
  console.log('ROLE-BUBBLE / CHAIR-CARD / PROGRESS ok')

  const dock = registered.find(entry => entry.opts.id === 'symposium-setup')
  let calls = 0
  let closed = 0
  const ordinaryProps = {
    ...baseProps,
    useProjection: (key) => key === 'agentPreset' ? 'standard' : baseProps.useProjection(key),
    symposium: { call: async () => { calls++; return null } },
    useTabInfo: () => ({ tab: { actions: { close: () => { closed++ } } } }),
  }
  if (renderText(ordinaryProps) !== '') throw new Error('standard session shows a configuration panel')
  if (closed !== 1) throw new Error('a restored standard-session configuration tab stays open')
  effectQueue = []
  if (textOf(dock.component(ordinaryProps)) !== '') throw new Error('standard session shows a configuration entry')
  for (const fn of effectQueue) fn()
  if (calls !== 0) throw new Error('standard session auto-loads Symposium configuration')
  if (tabTypes.some(type => type.kind === 'symposium-roles' && type.guide?.length)) {
    throw new Error('the global sidebar guide still offers the Symposium tab')
  }
  const commandView = registered.find(entry => entry.opts.name === 'conversation.chat.commandview')
  if (commandView?.opts.key !== 'symposium-roles' || commandView.component({ node: {
    name: 'symposium-roles', outcome: { text: '{"parallelLimit":4}' },
  } }) !== null) throw new Error('Symposium command rows are not suppressed')
  if (!textOf(dock.component(baseProps)).includes('会饮配置')) throw new Error('Symposium entry is missing')
  hookStore = []
  console.log('SESSION-SCOPE / CONFIG-RECEIPT ok')

  renderText()
  await settle()
  const level1 = renderText()
  if (!level1.includes('代码质量审核')) throw new Error('level 1 missing scenarios: ' + level1.slice(0, 80))
  for (const gone of ['有会长要求', '项目场景', '审我的改动']) {
    if (level1.includes(gone)) throw new Error('scenario card still shows ' + gone)
  }
  if (!level1.includes('5 个席位')) throw new Error('seat count does not include the chair: ' + level1.slice(0, 120))
  console.log('LEVEL1: ' + level1.slice(0, 160))
  // Deleting asks first: the click must open a confirmation, not remove anything.
  await click('删除', 0)
  const dialog = renderText()
  if (!dialog.includes('删除场景「代码质量审核」？')) throw new Error('delete did not ask for confirmation: ' + dialog.slice(0, 120))
  if (!dialog.includes('无法撤回')) throw new Error('confirmation does not warn about the loss')
  console.log('DELETE-CONFIRM ok')
  // Copying is a list-level action: it must open from the card without entering the scenario.
  await click('复制', 0)
  const copyModal = renderText()
  if (!copyModal.includes('复制为新场景')) throw new Error('copy dialog missing: ' + copyModal.slice(0, 120))
  if (!copyModal.includes('角色卡会一起复制')) throw new Error('copy dialog does not explain what is copied')
  console.log('SCENARIO-COPY ok')
  hookStore[9] = null
  hookStore[8] = null

  // Hook order inside RolesPanel:
  // 0 ref, 1 scenes, 2 active, 3 openScene, 4 list, 5 draft, 6 chairDraft, 7 flowDraft,
  // 8 pendingDelete, 9 copyDraft, 10 routes, 11 settings, 12 showSettings, 13 sceneDraft,
  // 14 error, 15 busy
  hookStore[11] = { parallelLimit: 3 }
  hookStore[12] = true
  const globalView = renderText()
  if (!globalView.includes('一轮的并行上限')) throw new Error('missing parallel limit')
  if (globalView.includes('渠道（provider）')) throw new Error('default model picker came back')
  if (globalView.includes('子智能体')) throw new Error('subagent block came back')
  console.log('GLOBAL ok (only the parallelism cap)')

  hookStore[12] = false
  hookStore[3] = 'code-review'
  renderText()
  await settle()
  const level2 = renderText()
  if (!level2.includes('会长')) throw new Error('level 2 missing chair: ' + level2.slice(0, 120))
  if (!level2.includes('评审员一')) throw new Error('level 2 missing role: ' + level2.slice(0, 120))
  if (!level2.includes('返回场景列表')) throw new Error('level 2 missing back button')
  if (!level2.includes('流程')) throw new Error('level 2 missing the flow card')
  if (!level2.includes('角色')) throw new Error('level 2 missing the roles group')
  if (!level2.includes('先盲后明')) throw new Error('flow card does not name its pattern')
  console.log('LEVEL2 ok: ' + level2.slice(0, 110))
  for (const needed of ['↑', '↓', '停用']) {
    if (!level2.includes(needed)) throw new Error('role card missing ' + needed)
  }
  // Flow and chair edit in the same modal frame as everything else.
  await click('编辑', 1)
  const flowModal = renderText()
  if (!flowModal.includes('编辑流程')) throw new Error('flow editor is not a modal: ' + flowModal.slice(0, 120))
  if (!flowModal.includes('发言方式')) throw new Error('flow modal lost its fields')
  console.log('FLOW-MODAL ok')
  hookStore[7] = null

  await click('编辑', 2)
  const chairModal = renderText()
  if (!chairModal.includes('编辑会长')) throw new Error('chair editor is not a modal: ' + chairModal.slice(0, 120))
  console.log('CHAIR-MODAL ok')
  hookStore[6] = null

  // The role editor must actually open from the card's 编辑 button.
  await click('编辑', -1)
  const editing = renderText()
  if (!editing.includes('工作手册')) throw new Error('role editor did not open: ' + editing.slice(0, 140))
  if (!editing.includes('保存')) throw new Error('role editor has no save action')
  // The simplified form keeps name + model + handbook only.
  for (const dropped of ['头衔', '一句话立场', '身份（系统提示正文）']) {
    if (editing.includes(dropped)) throw new Error('role editor still asks for ' + dropped)
  }
  if (!editing.includes('渠道')) throw new Error('role editor lost its model picker')
  console.log('ROLE-EDIT ok (name + model + handbook only)')
  // The enriched role form: reasoning level, tint, and the participation switch.
  if (!editing.includes('思考力度')) throw new Error('role editor missing reasoning level')
  if (!editing.includes('头像颜色')) throw new Error('role editor missing the colour picker')
  if (!editing.includes('参与不带名字的轮次')) throw new Error('role editor missing the participation switch')
  // Rename and copy both open their own dialogs from the scenario header.
  await click('编辑', 0)
  const renameModal = renderText()
  if (!renameModal.includes('编辑场景')) throw new Error('rename dialog missing: ' + renameModal.slice(0, 120))
  console.log('SCENARIO-RENAME ok')
  // The rename dialog is a single field now; id and description are not asked for.
  if (renameModal.includes('一句话说明')) throw new Error('rename dialog still asks for a description')
  if (renameModal.includes('建好后不可改')) throw new Error('rename dialog still shows the id rule')
  hookStore[13] = null

  hookStore[5] = null   // close the editor again

  // Opening a scenario that is NOT the active one used to crash: a conditional chip was
  // wrapped in createElement, so the false branch passed `null` as the element type
  // (React error #130). Mount fresh so no state leaks from the previous phase.
  const inactiveProps = {
    ...baseProps,
    symposium: {
      call: async (payload) => {
        if (payload.action === 'scenarios') return { scenarios, active: 'default', diagnostics: [] }
        if (payload.action === 'list') {
          return {
            scenario: 'code-review', scenarioName: '代码质量审核',
            chairInstructions: '', chairProvider: '', chairModel: '',
            active: 'default', roots: [], diagnostics: [],
            roles: [{ id: 'r1', name: '评审员一', title: '', stance: '', source: 'project', provider: '', model: '', hasSkill: false }],
          }
        }
        if (payload.action === 'config') return { parallelLimit: 3 }
        if (payload.action === 'routes') return { providers: [] }
        return {}
      },
    },
  }
  hookStore = []
  renderText(inactiveProps)
  await settle()
  hookStore[3] = 'code-review'
  renderText(inactiveProps)
  await settle()
  const inactive = renderText(inactiveProps)
  if (!inactive.includes('评审员一')) throw new Error('non-active scenario failed to render: ' + inactive.slice(0, 120))
  if (!inactive.includes('点上一层「设为当前」可设为默认')) throw new Error('inactive scenario missing its hint')
  console.log('INACTIVE-SCENARIO ok')
  console.log('ALL GOOD')
})().catch(error => {
  console.error('FAILED: ' + error.message + '\n' + (error.stack || ''))
  process.exit(1)
})
