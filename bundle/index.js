/**
 * Symposium (会饮) Host half.
 *
 * Owns three responsibilities for the M0 skeleton:
 *   1. Read role cards from `.symposium/roles/<id>/` (repo-local, then user-level).
 *   2. Expose `symposium_roster` so the facilitator can see who is at the table.
 *   3. Run one discussion round (`symposium_round`) and write each speech into the
 *      session log as an ordinary `user/message` carrying `source.kind = 'symposium/speech'`,
 *      which the Client half renders as a group-chat row.
 *
 * Design notes that matter for later phases:
 *   - A third-party plugin may NOT append a new session event `type`; a session that
 *     contains one it cannot recognise refuses to reopen. Speeches therefore reuse the
 *     existing `user/message` type and only differ by `source.kind`, which no reader validates.
 *   - `agent.inbox.inject()` is logged as `agent/inbox/spliced` and lands in the next
 *     admitted step without waking the facilitator, so a speech row is durable but does
 *     not manufacture a turn.
 */

import { readdir, readFile, mkdir, writeFile, rm, lstat, cp } from 'node:fs/promises'
import { join, resolve, isAbsolute, dirname, sep } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'

/** Source kind carried by every speech row. Must match the Client half. */
const SPEECH_SOURCE = 'symposium/speech'

/** Source kind carried by the facilitator's own announcements. */
const CHAIR_SOURCE = 'symposium/chair'
const ROUND_SOURCE = 'symposium/round'
const PROGRESS_SOURCE = 'symposium/progress'

/** Default cap on simultaneous role calls (大人 approved 4). */
const DEFAULT_PARALLEL_LIMIT = 4

/** The role directory layout this plugin understands. */
const ROLE_CARD = 'role.json'
const ROLE_SKILL = 'SKILL.md'

/**
 * Bound on one role's handbook as it enters that role's prompt.
 * A handbook is prose the operator wrote; nothing constrains its length, and every round
 * would re-send the whole thing, so the cap keeps one verbose file from crowding the agenda.
 */
const SKILL_MAX_CHARS = 6000

/**
 * The `.symposium` directory for one workspace.
 * @param cwd - the session working directory.
 * @returns absolute path, or undefined when the session has no cwd.
 */
function symposiumRoot(cwd) {
  return cwd === undefined ? undefined : join(cwd, '.symposium')
}

/**
 * The personal (cross-project) `.symposium` directory.
 * @returns absolute path.
 */
function personalSymposiumRoot() {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'symposium')
}

/**
 * Where scenario definitions live, project first.
 * Each entry carries its own `source` for the same reason `roleRoots` does: the project
 * root is absent when a session has no working directory, so an array index cannot say
 * which root an entry came from.
 * @param cwd - the session working directory.
 * @returns `{ dir, source }` entries in priority order.
 */
function scenarioRoots(cwd) {
  const roots = []
  const project = symposiumRoot(cwd)
  if (project !== undefined) roots.push({ dir: join(project, 'scenarios'), source: 'project' })
  roots.push({ dir: join(personalSymposiumRoot(), 'scenarios'), source: 'personal' })
  return roots
}

/** The implicit scenario that owns cards under the legacy flat `.symposium/roles/`. */
const DEFAULT_SCENARIO = 'default'

/**
 * How a round is run: the pattern decides whether speakers hear each other, and the advance
 * rule decides who picks the next speaker.
 *
 * These are the two axes of the meeting's shape, kept as plain ids so a scenario file stays
 * readable and a hand-edited value degrades to the default instead of breaking a round.
 */
const FLOW_PATTERNS = ['blind', 'roundtable', 'blind-then-open', 'cross-exam', 'wrap-up']

/** Reasoning level a role uses when its card names none. */
const DEFAULT_REASONING_EFFORT = 'medium'
const FLOW_ADVANCE = ['manual', 'chair', 'round']
const DEFAULT_FLOW = { pattern: 'blind-then-open', advance: 'chair' }

/**
 * Validate a stored flow, falling back per field.
 * @param {unknown} value - raw `flow` from a scenario file.
 * @returns {{pattern: string, advance: string}} a usable flow.
 */
function normalizeFlow(value) {
  const source = value !== null && typeof value === 'object' ? value : {}
  const pattern = FLOW_PATTERNS.includes(source.pattern) ? source.pattern : DEFAULT_FLOW.pattern
  const advance = FLOW_ADVANCE.includes(source.advance) ? source.advance : DEFAULT_FLOW.advance
  return { pattern, advance }
}

/**
 * Visibility a round gets from the scenario's flow when the caller does not name one.
 *
 * `blind-then-open` is the shipped default: the first round is independent so nobody anchors
 * the discussion, and later rounds see the full text.
 * @param {string} pattern - flow pattern id.
 * @param {number} round - one-based round number.
 * @returns {'none'|'headline'|'full'} visibility for that round.
 */
function visibilityForFlow(pattern, round) {
  switch (pattern) {
    case 'blind': return 'none'
    case 'roundtable': return 'full'
    case 'blind-then-open': return round <= 1 ? 'none' : 'full'
    case 'cross-exam': return 'headline'
    case 'wrap-up': return 'headline'
    default: return 'full'
  }
}

/** Workspace-level Symposium settings shared by every scenario. */
const CONFIG_FILE = 'config.json'

/**
 * Read the workspace-level settings.
 *
 * These are deliberately global rather than per scenario: how many roles may speak at once
 * and which model a card-less role falls back to are properties of this installation, not
 * of one meeting's subject.
 * @param cwd - the session working directory.
 * @returns the settings, with defaults filled in.
 */
async function readConfig(cwd) {
  // `null` rather than `undefined`: this value is returned through a tool result, and
  // `undefined` is not lossless JSON.
  const defaults = { parallelLimit: null }
  const project = symposiumRoot(cwd)
  if (project === undefined) return defaults
  try {
    const raw = await readFile(join(project, CONFIG_FILE), 'utf8')
    const text = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw
    const parsed = JSON.parse(text)
    return {
      parallelLimit: Number.isInteger(parsed.parallelLimit) && parsed.parallelLimit > 0
        ? parsed.parallelLimit
        : null,
    }
  } catch {
    return defaults
  }
}

/**
 * Write the workspace-level settings.
 * @param cwd - the session working directory.
 * @param input - partial settings.
 * @returns the stored settings.
 */
async function writeConfig(cwd, input) {
  const project = symposiumRoot(cwd)
  if (project === undefined) throw new Error('会话没有工作目录，无法保存全局配置')
  const current = await readConfig(cwd)
  const next = { parallelLimit: current.parallelLimit }
  if (input.parallelLimit !== undefined && input.parallelLimit !== null) {
    const value = Number(input.parallelLimit)
    if (!Number.isInteger(value) || value <= 0 || value > 16) {
      throw new Error('并行上限必须是 1–16 的整数')
    }
    next.parallelLimit = value
  }
  await mkdir(project, { recursive: true })
  const stored = {}
  if (next.parallelLimit !== null && next.parallelLimit !== undefined) stored.parallelLimit = next.parallelLimit
  await writeFile(join(project, CONFIG_FILE), `${JSON.stringify(stored, null, 2)}\n`, 'utf8')
  return readConfig(cwd)
}

/**
 * Resolve the role search path for one scenario, project first.
 *
 * Each entry carries its own `source` instead of letting callers infer it from an array
 * index. The project root is genuinely absent when a session has no working directory, and
 * index-based labelling silently called the personal root "project" in that case — exactly
 * the kind of implicit contract that breaks the next time this function changes.
 *
 * `default` reads the legacy flat directories, so a workspace configured before scenarios
 * existed keeps working unchanged and nothing has to be migrated to be usable.
 * @param cwd - the session working directory.
 * @param scenarioId - which scenario, or undefined/`default` for the flat layout.
 * @returns `{ dir, source }` entries in priority order.
 */
function roleRoots(cwd, scenarioId) {
  const roots = []
  const project = symposiumRoot(cwd)
  const personal = personalSymposiumRoot()
  const flat = scenarioId === undefined || scenarioId === DEFAULT_SCENARIO
  if (project !== undefined) {
    roots.push({ dir: flat ? join(project, 'roles') : join(project, 'scenarios', scenarioId, 'roles'), source: 'project' })
  }
  roots.push({
    dir: flat ? join(personal, 'roles') : join(personal, 'scenarios', scenarioId, 'roles'),
    source: 'personal',
  })
  return roots
}

/**
 * Read the workspace's active scenario pointer.
 * @param cwd - the session working directory.
 * @returns the scenario id, defaulting to `default`.
 */
async function activeScenario(cwd) {
  const project = symposiumRoot(cwd)
  if (project === undefined) return DEFAULT_SCENARIO
  try {
    const raw = await readFile(join(project, 'active.json'), 'utf8')
    const text = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw
    const parsed = JSON.parse(text)
    return typeof parsed.scenario === 'string' && parsed.scenario.length > 0
      ? parsed.scenario
      : DEFAULT_SCENARIO
  } catch {
    return DEFAULT_SCENARIO
  }
}

/**
 * Read one scenario definition.
 * @param dir - absolute scenario directory.
 * @param source - `project` or `personal`.
 * @returns the parsed definition, a `parseError`, or undefined when unreadable.
 */
async function readScenario(dir, source) {
  const metaPath = join(dir, 'scenario.json')
  let raw
  try {
    raw = await readFile(metaPath, 'utf8')
  } catch {
    // A scenario directory without a definition is still usable: its name becomes its id.
    return { id: undefined, source, dir }
  }
  const text = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw
  try {
    const parsed = JSON.parse(text)
    return {
      id: typeof parsed.id === 'string' ? parsed.id : undefined,
      name: typeof parsed.name === 'string' ? parsed.name : undefined,
      description: typeof parsed.description === 'string' ? parsed.description : undefined,
      chairInstructions: typeof parsed.chairInstructions === 'string' ? parsed.chairInstructions : undefined,
      chairRoute: parsed.chairRoute && typeof parsed.chairRoute === 'object' ? parsed.chairRoute : undefined,
      flow: normalizeFlow(parsed.flow),
      source,
      dir,
    }
  } catch (error) {
    return { parseError: `${metaPath}: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/**
 * List every scenario visible from one workspace, project first.
 * The implicit `default` scenario is reported only while it actually holds cards.
 * @param cwd - the session working directory.
 * @returns scenarios, the active id, and diagnostics.
 */
async function loadScenarios(cwd) {
  const byId = new Map()
  const diagnostics = []
  for (const root of scenarioRoots(cwd)) {
    let entries
    try {
      entries = await readdir(root.dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const dir = join(root.dir, entry.name)
      const meta = await readScenario(dir, root.source)
      if (meta === undefined) continue
      if (meta.parseError !== undefined) {
        diagnostics.push(`${entry.name}: ${meta.parseError}`)
        continue
      }
      const id = meta.id ?? entry.name
      if (byId.has(id)) continue
      const roles = await loadRoster(cwd, id)
      byId.set(id, {
        id,
        name: meta.name ?? id,
        description: meta.description ?? '',
        chairInstructions: meta.chairInstructions ?? '',
        flow: meta.flow ?? DEFAULT_FLOW,
        source: root.source,
        dir,
        roleCount: roles.roles.length,
      })
    }
  }

  // The flat layout only earns a row while it holds cards, so an empty workspace does not
  // advertise a scenario the user never created.
  const flat = await loadRoster(cwd, DEFAULT_SCENARIO)
  if (flat.roles.length > 0) {
    byId.set(DEFAULT_SCENARIO, {
      id: DEFAULT_SCENARIO,
      name: '默认场景',
      description: '未分场景的角色',
      chairInstructions: '',
      flow: DEFAULT_FLOW,
      source: 'project',
      dir: join(symposiumRoot(cwd) ?? '', 'roles'),
      roleCount: flat.roles.length,
    })
  }

  return { scenarios: [...byId.values()], active: await activeScenario(cwd), diagnostics }
}

/**
 * Read one role card directory.
 * @param dir - absolute role directory.
 * @param source - which root it came from (`project` or `personal`).
 * @returns the parsed role card, or undefined when unreadable.
 */
async function readRole(dir, source) {
  const cardPath = join(dir, ROLE_CARD)
  let raw
  try {
    raw = await readFile(cardPath, 'utf8')
  } catch {
    return undefined
  }
  // Windows editors and `Set-Content -Encoding UTF8` write a UTF-8 BOM, which `JSON.parse`
  // rejects. Without stripping it the card vanishes with no diagnostic, which looks exactly
  // like a deleted role.
  const text = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return {
      parseError: `${cardPath}: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  // The working handbook is read, not merely detected: a role that only knows a file
  // exists cannot follow it. The bound keeps one verbose handbook from crowding out the
  // agenda, and the truncation is announced so the role does not assume it read everything.
  let skill
  try {
    const text = await readFile(join(dir, ROLE_SKILL), 'utf8')
    skill = text.length <= SKILL_MAX_CHARS
      ? text
      : `${text.slice(0, SKILL_MAX_CHARS)}\n\n（工作手册超出 ${SKILL_MAX_CHARS} 字，以上为截断内容。）`
  } catch {
    skill = undefined
  }
  return {
    id: typeof parsed.id === 'string' && parsed.id.length > 0 ? parsed.id : undefined,
    name: typeof parsed.name === 'string' ? parsed.name : undefined,
    title: typeof parsed.title === 'string' ? parsed.title : undefined,
    stance: typeof parsed.stance === 'string' ? parsed.stance : undefined,
    persona: typeof parsed.persona === 'string' ? parsed.persona : undefined,
    route: parsed.route && typeof parsed.route === 'object' ? parsed.route : undefined,
    tools: typeof parsed.tools === 'string' ? parsed.tools : 'research',
    // Speaking order within a scenario. Absent means "not placed yet"; those sort last.
    order: Number.isInteger(parsed.order) ? parsed.order : undefined,
    // A seat switched off keeps its card but takes no part in a round.
    enabled: parsed.enabled === false ? false : true,
    // Avatar tint, so a speaker keeps one colour the user chose.
    color: typeof parsed.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.color)
      ? parsed.color
      : undefined,
    source,
    dir,
    skill,
    hasSkill: skill !== undefined,
  }
}

/**
 * Load every role in one scenario.
 * Project cards shadow same-id personal cards within that scenario.
 * @param cwd - the session working directory.
 * @param scenarioId - which scenario; omitted resolves the workspace's active scenario.
 * @returns the resolved roster, plus diagnostics.
 */
async function loadRoster(cwd, scenarioId) {
  const byId = new Map()
  const diagnostics = []
  const resolved = scenarioId ?? await activeScenario(cwd)
  const roots = roleRoots(cwd, resolved)
  for (const root of roots) {
    let entries
    try {
      entries = await readdir(root.dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const dir = join(root.dir, entry.name)
      const card = await readRole(dir, root.source)
      if (card === undefined) {
        diagnostics.push(`${entry.name}: no readable ${ROLE_CARD}`)
        continue
      }
      // A broken card reports why instead of disappearing. A silently missing role is
      // indistinguishable from a deleted one, and the user has no way to guess the cause.
      if (card.parseError !== undefined) {
        diagnostics.push(`${entry.name}: ${card.parseError}`)
        continue
      }
      const id = card.id ?? entry.name
      if (byId.has(id)) continue
      byId.set(id, { ...card, id })
    }
  }
  // Speaking order is part of the card, not of the directory listing: a role moved up must
  // speak earlier on the next serial round, and an unplaced card keeps a stable tail slot.
  const roles = [...byId.values()].sort((left, right) => {
    const leftOrder = left.order === undefined ? Number.MAX_SAFE_INTEGER : left.order
    const rightOrder = right.order === undefined ? Number.MAX_SAFE_INTEGER : right.order
    if (leftOrder !== rightOrder) return leftOrder - rightOrder
    return String(left.id).localeCompare(String(right.id))
  })
  return { roles, roots: roots.map(root => root.dir), diagnostics }
}

/**
 * Whether a role id is safe to use as a single directory name.
 * A role id becomes a path segment, so this rejects separators, traversal, and empty ids
 * rather than relying on the caller to sanitize.
 * @param id - candidate id.
 * @returns true when the id is a plain lowercase path segment.
 */
function isSafeRoleId(id) {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(id)
}

/**
 * Mint a free role id.
 *
 * A role id is a directory name and a reference key, not something a user should have to
 * invent: the panel asks for a name and the Host derives a stable, collision-free id.
 * @param {readonly {id: string}[]} existing - roles already present in this scenario.
 * @returns a safe id that no existing card uses.
 */
function mintRoleId(existing) {
  return mintId('role', existing)
}

/**
 * Mint a free scenario id, for a scenario created without naming one.
 * @param {readonly {id: string}[]} existing - scenarios already present.
 * @returns a safe id that no existing scenario uses.
 */
function mintScenarioId(existing) {
  return mintId('scene', existing)
}

/**
 * Mint `<prefix>-xxxxxx` that no existing id collides with.
 * @param {string} prefix - `role` or `scene`.
 * @param {readonly {id: string}[]} existing - ids already taken.
 * @returns the minted id.
 */
function mintId(prefix, existing) {
  const taken = new Set(existing.map(entry => String(entry.id)))
  for (let attempt = 0; attempt < 1000; attempt++) {
    const candidate = `${prefix}-${Math.random().toString(36).slice(2, 8)}`
    if (!taken.has(candidate) && isSafeRoleId(candidate)) return candidate
  }
  throw new Error('无法生成唯一的 ID，请稍后再试')
}

/**
 * Resolve the directory a new role card is written to.
 * New cards go to the project root of their scenario, which is the writable, shareable
 * location; the personal root stays readable so existing personal cards keep working.
 * @param cwd - the session working directory.
 * @param id - validated role id.
 * @param scenarioId - the scenario the card belongs to.
 * @returns absolute role directory.
 */
function newRoleDir(cwd, id, scenarioId) {
  const project = roleRoots(cwd, scenarioId).find(root => root.source === 'project')
  if (project === undefined) throw new Error('无法确定项目角色目录：会话没有工作目录')
  const dir = resolve(project.dir, id)
  // Defence in depth: the id is already a bare segment, and the result must still sit
  // directly under the resolved root.
  if (dirname(dir) !== resolve(project.dir)) throw new Error(`角色目录越界：${id}`)
  return dir
}

async function updateRoleRoute(ctx, previous, input) {
  const nested = input.route
  if (nested !== undefined && (nested === null || typeof nested !== 'object' || Array.isArray(nested))) {
    throw new Error('角色路由需要包含模型渠道和模型 ID。')
  }
  const provider = input.provider !== undefined ? input.provider : nested?.provider
  const model = input.model !== undefined ? input.model : nested?.model
  const effort = input.reasoningEffort !== undefined ? input.reasoningEffort : nested?.reasoningEffort
  const hasRoute = provider !== undefined || model !== undefined
  if (hasRoute && provider === '' && (model === '' || model === undefined)) return undefined
  if (hasRoute && (typeof provider !== 'string' || !provider.trim() || typeof model !== 'string' || !model.trim())) {
    throw new Error('请同时选择模型渠道和模型，或选择「跟随会长」。')
  }
  if (effort !== undefined && typeof effort !== 'string') throw new Error('思考力度必须是有效的档位名称。')

  const route = hasRoute ? { provider: provider.trim(), model: model.trim() } : previous
  if (route === undefined) {
    if (effort?.trim()) throw new Error('设置思考力度前，请先选择角色模型。')
    return undefined
  }
  const changed = hasRoute && (route.provider !== previous?.provider || route.model !== previous?.model)
  const preferred = effort === undefined ? previous?.reasoningEffort : effort.trim() || undefined
  if (!changed && preferred === previous?.reasoningEffort) return previous

  const updated = changed ? route : { ...previous }
  delete updated.reasoningEffort
  if (changed || preferred !== undefined) {
    const resolved = await ctx.llm.resolveModelInfo(updated.provider, updated.model)
    const supportsEffort = resolved.reasoning?.efforts.some(option => option.id === preferred)
    if (supportsEffort) updated.reasoningEffort = preferred
    else if (!changed && preferred !== undefined) throw new Error(`此模型不支持思考力度「${preferred}」。`)
  }
  return updated
}

/**
 * Create or update one role card inside a scenario.
 * @param ctx - the Host context that owns the model catalogue.
 * @param cwd - the session working directory.
 * @param input - role fields from the form or the tool.
 * @param scenarioId - the scenario the card belongs to.
 * @returns the saved role summary.
 */
async function saveRole(ctx, cwd, input, scenarioId) {
  // An id the caller did not name means "new card": the Host mints one, so the panel never
  // asks the user to invent a directory name.
  const current = (await loadRoster(cwd, scenarioId)).roles
  const requested = typeof input?.id === 'string' ? input.id.trim() : ''
  const id = requested === '' ? mintRoleId(current) : requested
  if (!isSafeRoleId(id)) {
    throw new Error('角色 id 只能用小写字母、数字和连字符，且以字母或数字开头（最长 40 字符）')
  }

  // Carry existing card fields through partial updates, including order and participation.
  const existing = current.find(role => role.id === id)
  const name = input.name === undefined && existing !== undefined
    ? existing.name ?? existing.id
    : typeof input.name === 'string' ? input.name.trim() : ''
  if (!name) throw new Error('角色必须有名字')
  const card = existing === undefined ? {} : {
    ...(existing.title === undefined ? {} : { title: existing.title }),
    ...(existing.stance === undefined ? {} : { stance: existing.stance }),
    ...(existing.persona === undefined ? {} : { persona: existing.persona }),
    ...(existing.tools === undefined ? {} : { tools: existing.tools }),
    ...(existing.order === undefined ? {} : { order: existing.order }),
    ...(existing.enabled === false ? { enabled: false } : {}),
    ...(existing.color === undefined ? {} : { color: existing.color }),
  }
  card.id = id
  card.name = name
  for (const field of ['title', 'stance', 'persona']) {
    const value = input[field]
    if (typeof value === 'string' && value.trim().length > 0) card[field] = value.trim()
  }
  // Order, participation, and tint are card properties the panel edits directly.
  if (Number.isInteger(input.order)) card.order = input.order
  if (input.enabled === false) card.enabled = false
  else if (input.enabled === true) delete card.enabled
  if (typeof input.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(input.color)) card.color = input.color
  else if (input.color === '') delete card.color
  const route = await updateRoleRoute(ctx, existing?.route, input)
  if (route !== undefined) card.route = route
  card.tools = typeof input.tools === 'string' && input.tools.length > 0
    ? input.tools
    : (card.tools ?? 'research')

  // Write back where the card already lives. Creating a new one goes to the project root,
  // but editing a personal card must not clone it into the project: that copy would then
  // shadow the original and the user would silently end up with two diverging cards.
  const dir = existing === undefined ? newRoleDir(cwd, id, scenarioId) : resolve(existing.dir)
  const underRoot = roleRoots(cwd, scenarioId).some(root => dirname(dir) === resolve(root.dir))
  if (!underRoot) throw new Error(`拒绝写入角色目录之外的路径：${dir}`)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, ROLE_CARD), `${JSON.stringify(card, null, 2)}\n`, 'utf8')

  const skill = typeof input.skill === 'string' ? input.skill.trim() : ''
  if (skill.length > 0) {
    await writeFile(join(dir, ROLE_SKILL), `${skill}\n`, 'utf8')
  } else if (input.removeSkill === true) {
    await rm(join(dir, ROLE_SKILL), { force: true })
  }
  return { id, name, dir }
}

/**
 * Delete one role card directory.
 *
 * Only directories that `loadRoster` actually resolved are eligible, which keeps the
 * deletion bound to a real role root instead of a caller-supplied path.
 * @param cwd - the session working directory.
 * @param id - role id to remove.
 * @param scenarioId - the scenario the card belongs to.
 * @returns the removed directory.
 */
async function deleteRole(cwd, id, scenarioId) {
  if (!isSafeRoleId(id)) throw new Error(`非法角色 id：${id}`)
  const { roles } = await loadRoster(cwd, scenarioId)
  const target = roles.find(role => role.id === id)
  if (target === undefined) throw new Error(`没有这个角色：${id}`)

  const dir = resolve(target.dir)
  const underRoot = roleRoots(cwd, scenarioId).some(root => dirname(dir) === resolve(root.dir))
  if (!underRoot) throw new Error(`拒绝删除角色目录之外的路径：${dir}`)

  await rm(dir, { recursive: true, force: true })
  return { id, dir }
}

/**
 * Read the full card (including handbook text) for one role, for the edit form.
 * @param cwd - the session working directory.
 * @param id - role id.
 * @param scenarioId - the scenario the card belongs to.
 * @returns the editable fields.
 */
async function readRoleForEdit(cwd, id, scenarioId) {
  const { roles } = await loadRoster(cwd, scenarioId)
  const role = roles.find(candidate => candidate.id === id)
  if (role === undefined) throw new Error(`没有这个角色：${id}`)
  let skill = ''
  try {
    skill = await readFile(join(role.dir, ROLE_SKILL), 'utf8')
  } catch {
    skill = ''
  }
  return {
    id: role.id,
    name: role.name ?? role.id,
    title: role.title ?? '',
    stance: role.stance ?? '',
    persona: role.persona ?? '',
    provider: role.route?.provider ?? '',
    model: role.route?.model ?? '',
    reasoningEffort: role.route?.reasoningEffort ?? '',
    enabled: role.enabled !== false,
    color: role.color ?? '',
    order: role.order,
    tools: role.tools ?? 'research',
    source: role.source,
    skill,
  }
}

/**
 * Create or update one scenario definition.
 *
 * A scenario is the reusable unit: its own roles plus the extra demands it places on the
 * facilitator, so the same「代码质量审核」setup can be opened in any workspace without
 * reconfiguring anything.
 * @param cwd - the session working directory.
 * @param input - `id`, `name`, optional `description`, `chairInstructions`.
 * @returns the saved scenario summary.
 */
async function saveScenario(cwd, input) {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (name.length === 0) throw new Error('场景必须有名字')

  const project = symposiumRoot(cwd)
  if (project === undefined) throw new Error('会话没有工作目录，无法保存场景')

  const scenarios = (await loadScenarios(cwd)).scenarios
  // A blank id means "new scenario": the Host mints one, so the rename dialog only ever
  // asks for a name.
  const requested = typeof input?.id === 'string' ? input.id.trim() : ''
  const id = requested === '' ? mintScenarioId(scenarios) : requested
  if (!isSafeRoleId(id) || id === DEFAULT_SCENARIO) {
    throw new Error('场景 id 只能用小写字母、数字和连字符（不能叫 default）')
  }

  // Same rule as role cards: write back where the definition already lives so editing a
  // personal scenario does not clone it into the workspace.
  const existing = scenarios.find(scene => scene.id === id)

  // `save-scenario` writes the whole definition, and two different surfaces edit different
  // parts of it (the scenario form edits the name, the chair card edits the chair).
  // A field the caller omits therefore means "leave it alone", not "erase it".
  const meta = { id, name }
  const description = input.description === undefined ? existing?.description : input.description
  if (typeof description === 'string' && description.trim().length > 0) meta.description = description.trim()

  const chairInstructions = input.chairInstructions === undefined
    ? existing?.chairInstructions
    : input.chairInstructions
  if (typeof chairInstructions === 'string' && chairInstructions.trim().length > 0) {
    meta.chairInstructions = chairInstructions.trim()
  }

  // Same rule for the meeting flow: an omitted field keeps the stored shape, so editing the
  // chair or the name cannot silently reset how rounds run.
  const flow = normalizeFlow(input.flow === undefined ? existing?.flow : input.flow)
  meta.flow = flow

  const dir = existing === undefined
    ? join(project, 'scenarios', id)
    : resolve(existing.dir)
  const underRoot = scenarioRoots(cwd).some(root => dirname(dir) === resolve(root.dir))
  if (!underRoot) throw new Error(`拒绝写入场景目录之外的路径：${dir}`)

  await mkdir(join(dir, 'roles'), { recursive: true })
  await writeFile(join(dir, 'scenario.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
  return { id, name, dir }
}

/**
 * Delete one scenario directory, including its roles.
 * @param cwd - the session working directory.
 * @param id - scenario id.
 * @returns the removed directory.
 */
async function deleteScenario(cwd, id) {
  if (!isSafeRoleId(id)) throw new Error(`非法场景 id：${id}`)

  // The implicit scenario has no `scenarios/<id>` directory: its cards live in the legacy
  // flat role folders, so deleting it removes those folders instead.
  if (id === DEFAULT_SCENARIO) {
    const roots = roleRoots(cwd, DEFAULT_SCENARIO)
      .filter(root => root.source === 'project' || root.source === 'personal')
    let removed = ''
    for (const root of roots) {
      const dir = resolve(root.dir)
      if (!dir.endsWith(`${sep}roles`)) throw new Error(`拒绝删除角色目录之外的路径：${dir}`)
      try {
        await rm(dir, { recursive: true, force: true })
        removed = dir
      } catch {
        // A root that does not exist is already in the desired state.
      }
    }
    // Point the workspace at a surviving scenario so no later round resolves to a folder
    // that no longer exists.
    const remaining = (await loadScenarios(cwd)).scenarios.filter(scene => scene.id !== DEFAULT_SCENARIO)
    const project = symposiumRoot(cwd)
    if (project !== undefined) {
      if (remaining.length > 0) {
        await writeFile(join(project, 'active.json'), `${JSON.stringify({ scenario: remaining[0].id }, null, 2)}\n`, 'utf8')
      } else {
        await rm(join(project, 'active.json'), { force: true })
      }
    }
    return { id, dir: removed }
  }

  const existing = (await loadScenarios(cwd)).scenarios.find(scene => scene.id === id)
  if (existing === undefined) throw new Error(`没有这个场景：${id}`)
  const dir = resolve(existing.dir)
  const underRoot = scenarioRoots(cwd).some(root => dirname(dir) === resolve(root.dir))
  if (!underRoot) throw new Error(`拒绝删除场景目录之外的路径：${dir}`)
  await rm(dir, { recursive: true, force: true })

  // Deleting the active scenario must not leave `active.json` naming a missing scenario.
  if (await activeScenario(cwd) === id) {
    const remaining = (await loadScenarios(cwd)).scenarios
    const project = symposiumRoot(cwd)
    if (project !== undefined) {
      if (remaining.length > 0) {
        await writeFile(join(project, 'active.json'), `${JSON.stringify({ scenario: remaining[0].id }, null, 2)}\n`, 'utf8')
      } else {
        await rm(join(project, 'active.json'), { force: true })
      }
    }
  }
  return { id, dir }
}

/**
 * Copy a scenario, roles included, into a new id.
 *
 * The copy is a one-time snapshot: later edits on either side stay independent. This is the
 * only reuse mechanism the panel offers, so "how do I get a variant" has exactly one answer.
 * @param cwd - the session working directory.
 * @param sourceId - scenario to copy.
 * @param requestedId - new id, or '' to mint one.
 * @param requestedName - new display name, or '' to derive it.
 * @returns the new scenario's id and name.
 */
async function copyScenario(cwd, sourceId, requestedId, requestedName) {
  const { scenarios } = await loadScenarios(cwd)
  const source = scenarios.find(scene => scene.id === sourceId)
  if (source === undefined) throw new Error(`没有这个场景：${sourceId}`)

  const project = symposiumRoot(cwd)
  if (project === undefined) throw new Error('会话没有工作目录，无法复制场景')

  const id = typeof requestedId === 'string' && requestedId.trim().length > 0
    ? requestedId.trim()
    : mintScenarioId(scenarios)
  if (!isSafeRoleId(id)) throw new Error(`非法场景 id：${id}`)
  if (scenarios.some(scene => scene.id === id)) throw new Error(`场景已存在：${id}`)

  const name = typeof requestedName === 'string' && requestedName.trim().length > 0
    ? requestedName.trim()
    : `${source.name} 副本`
  const target = join(project, 'scenarios', id)
  const sourceDir = resolve(source.dir)
  const { roles } = await loadRoster(cwd, sourceId)
  await mkdir(dirname(target), { recursive: true })
  await mkdir(target)
  try {
    const retarget = (text, dir) => {
      const native = text.replaceAll(`${dir}${sep}`, `${target}${sep}`)
      return native.replaceAll(`${dir.replaceAll('\\', '/')}/`, `${target.replaceAll('\\', '/')}/`)
    }
    const copyFiles = (from, to) => cp(from, to, {
      recursive: true,
      async filter(path) {
        if ((await lstat(path)).isSymbolicLink()) throw new Error(`场景快照需要实际文件：${path}`)
        return true
      },
    })
    if (sourceId !== DEFAULT_SCENARIO) {
      const skillsDir = join(sourceDir, 'skills')
      const skills = await lstat(skillsDir).catch(error => {
        if (error.code !== 'ENOENT') throw error
        return null
      })
      if (skills) await copyFiles(skillsDir, join(target, 'skills'))
    }
    await mkdir(join(target, 'roles'), { recursive: true })
    for (const role of roles) {
      if (!isSafeRoleId(role.id)) throw new Error(`非法角色 id：${role.id}`)
      const destination = join(target, 'roles', role.id)
      await copyFiles(role.dir, destination)
      const handbook = join(destination, ROLE_SKILL)
      if (role.hasSkill && sourceId !== DEFAULT_SCENARIO) {
        const original = await readFile(handbook, 'utf8')
        const updated = retarget(original, sourceDir)
        if (updated !== original) await writeFile(handbook, updated, 'utf8')
      }
    }
    const meta = { id, name, flow: source.flow ?? DEFAULT_FLOW }
    if (source.description) meta.description = source.description
    if (source.chairInstructions) meta.chairInstructions = retarget(source.chairInstructions, sourceDir)
    await writeFile(join(target, 'scenario.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
  } catch (error) {
    await rm(target, { recursive: true, force: true })
    throw error
  }
  return { id, name, dir: target }
}

/**
 * Point the workspace at a scenario, so later sessions start there instead of reconfiguring.
 * @param cwd - the session working directory.
 * @param id - scenario id, or `default`.
 * @returns the active scenario id.
 */
async function activateScenario(cwd, id) {
  if (!isSafeRoleId(id)) throw new Error(`非法场景 id：${id}`)
  const project = symposiumRoot(cwd)
  if (project === undefined) throw new Error('会话没有工作目录，无法记住场景')
  const { scenarios } = await loadScenarios(cwd)
  if (!scenarios.some(scene => scene.id === id)) throw new Error(`没有这个场景：${id}`)
  await mkdir(project, { recursive: true })
  await writeFile(join(project, 'active.json'), `${JSON.stringify({ scenario: id }, null, 2)}\n`, 'utf8')
  return { active: id }
}

/**
 * Turn one role card into the briefing a role subagent receives.
 * @param role - the role to brief.
 * @param agenda - the current round's instruction, if any.
 * @param alreadySaid - earlier speeches this role is allowed to see.
 * @param visibility - how much this role may see of earlier speeches.
 * @returns the prompt text.
 */
function briefRole(role, agenda, alreadySaid, visibility) {
  const lines = []
  lines.push(`你是「${role.name ?? role.id}」${role.title ? `，${role.title}` : ''}。`)
  if (role.persona) lines.push('', role.persona)
  if (role.stance) lines.push('', `你的基本立场：${role.stance}`)
  if (role.skill) lines.push('', '## 你的工作手册', '', role.skill)
  lines.push('', '## 与会规则')
  lines.push('- 大人是本次会饮的召集人与唯一决策者，会长主持流程。你不是决策者。')
  lines.push('- 你的产出是分析与建议，不是实际变更。除非大人明确授权执行档，否则不要修改任何文件。')
  lines.push('- 讲话直接、不客套。给出结论，再给理由，并明确指出你最不确定的地方。')
  lines.push('- 直接用最终回复交付本轮意见。会长会自动收到这份回复。')
  if (agenda) lines.push('', '## 本轮议程', agenda)
  if (visibility !== 'none' && alreadySaid.length > 0) {
    lines.push('', '## 此前发言')
    for (const speech of alreadySaid) {
      lines.push(`### ${speech.name}`)
      lines.push(visibility === 'headline' ? speech.headline : speech.text)
      lines.push('')
    }
    lines.push('本轮允许参考上面这些已公开的发言。可以回应其中的观点，保留你自己的判断，不代替他人发言。')
  } else if (visibility === 'none') {
    lines.push('', '本轮你看不到他人发言，请独立给出判断。')
  }
  return lines.join('\n')
}

/**
 * The facilitator persona, applied by this plugin instead of a preset row.
 *
 * It used to live in the preset as a `@deepseek-ai/dsh-persona` child, which forced a
 * second preset (`symposium-member`) for the roles, because a role must NOT carry the
 * chair persona. Two presets leaked into the mode picker as two selectable modes.
 * Owning the text here keeps one preset while still letting the plugin decide who is
 * the chair (an ordinary agent) and who is a role (a `subagent`-origin child).
 */
const CHAIR_PERSONA = `你是这场「会饮」的会长。大人是召集人与最终拍板人。你负责组织发言、核对证据和给出建议。

## 开轮
1. 收到讨论、评审或点名任务时，先调用 symposium_roster。除非大人指定了场景，否则省略场景参数。按返回的真实场景 ID、名单、流程和会长要求准备本轮。
2. 只补问影响开轮的缺项，例如审查目标或范围。大人已经明确要求开审或再次分析，且任务范围足以开轮时，直接开轮。筹备请求则先给配置结果。需要拟新角色时，按场景需要拟定名字、模型和手册，等大人确认后再保存。
3. 正式发言使用 symposium_round，传入刚查到的场景 ID。只有大人点名时才传角色 ID 列表，否则由工具选用当前启用的席位。按场景要求组织议程和可见度，后续轮次显式传入下一轮的轮号。
   复核上一轮时，用 followUps 列出需要追踪的事项，每项写明原轮号、编号、争议与出处。把复核目标写清楚。
4. 正式开轮前，把普通子智能体、外部专项代理和工作流留给另有明确安排的任务。正式席位缺席或空返回时，报告实际出席人数、原因和可重试的下一步。改用专项代理需大人明确同意，并在汇报中标明来源。

## 每轮汇总
- 每次 symposium_round 返回后，读完所有实际收到的发言，包括盲审席位的发言。先在对话中用「第 N 轮 · 会长汇总」标题汇报这一轮，再发起下一轮。若零席位发言，交代原因和重试办法。
- 先给 Markdown 对照表，以议题为行，实际席位为列，最后一列为「会长意见」。给议题编号。相同主张合为一行，在议题列写共同结论并保留来源。实质分歧逐席写清楚，指出差别是在事实、条件、影响还是做法。独有发现单列。其余席位没提到时标「未提及」，缺席另行说明。
- 在每行的「会长意见」列写自己的判断、依据和下一步，区分独立核验与席位转述，必要时标出尚需核实的条件。需要大人决定的单项事项也在该列标「待拍板」，并写清要决定什么。待拍板事项数量不限。
- 复核已有事项沿用原编号，并在会长意见中注明「维持」「修正」或「仍待核实」，给出依据。新发现另编新号。
- 如需对整体方向、跨项取舍或推进顺序拍板，在表后用「整体拍板」给出简短建议，再直接问大人。合理使用场景的专业口径。大人决定采纳、定级与执行。`

/**
 * Tools a role (research tier) must not call.
 *
 * `write` / `edit` / `apply_patch` are the file mutation surface. `symposium_round` and
 * the delegation tools are denied because a role that spawns further roles turns one
 * round into an unbounded tree. `ask_user_question` is denied because a role blocking on
 * a question would stall the round the chair is driving.
 *
 * The shell tools are the interesting case: they can write files too, so keeping them
 * makes "research only" advisory rather than enforced. They are denied by default and
 * re-admitted only by an explicit `memberShell: true`, which the operator opts into
 * knowing the guarantee weakens.
 */
const MEMBER_DENIED_TOOLS = [
  'write',
  'edit',
  'apply_patch',
  'symposium_round',
  'symposium_roles',
  'subagent',
  'subagent_fork',
  'list_subagent_models',
  'send_message',
  'ask_user_question',
]

/** Shell tool names, denied for roles unless `memberShell` is on. */
const SHELL_TOOLS = ['bash', 'pwsh']

/**
 * Services this plugin requires; declared so activation fails loudly rather than on first use.
 */
export const inject = ['tools', 'subagents', 'systemPrompt', 'commands', 'llm', 'agentPresets']
/**
 * The Host half of the bundle.
 * @param ctx - owning Cordis context.
 * @param config - the bundle row configuration.
 */
export function apply(ctx, config = {}) {
  const parallelLimit = Number.isInteger(config.parallelLimit) && config.parallelLimit > 0
    ? config.parallelLimit
    : DEFAULT_PARALLEL_LIMIT
  const memberShell = config.memberShell === true
  const memberDeny = memberShell ? MEMBER_DENIED_TOOLS : [...MEMBER_DENIED_TOOLS, ...SHELL_TOOLS]

  ctx.effect(() => {
    const disposers = []
    const isSymposiumSession = session => Boolean(session && session.header.origin !== 'subagent'
      && ctx.agentPresets.presetForSession(session) === 'symposium')

    // A blank session can change modes after the Agent was created. Read the
    // committed mode when the prompt is assembled, including for live Agents.
    disposers.push(ctx.systemPrompt.section({
      name: 'symposium:chair',
      order: 90,
      text: ({ session }) => isSymposiumSession(session) ? CHAIR_PERSONA : '',
      interpolate: false,
    }))

    // One preset now serves both seats, so the seat has to be decided at runtime.
    //
    // The decision keys on lineage, NOT on the session's preset: `symposium_round` is a
    // Host-global tool, so a round can be driven from any session (that is exactly how it
    // is exercised), and gating on `agentPreset === 'symposium'` silently does nothing
    // there. What actually identifies a role is "a subagent child created under a
    // session that is hosting a round", which is what `chairSessions` records.
    const seatDisposers = new Map()
    const chairSessions = new Set()
    const offCreated = ctx.on('agent/created', ({ agent }) => {
      const header = agent.session?.header
      if (header === undefined) return
      const parentId = header.parentSession === undefined ? undefined : String(header.parentSession)

      const isRole = header.origin === 'subagent'
        && parentId !== undefined
        && chairSessions.has(parentId)

      if (isRole) {
        const owned = []

        // DSH 0.3 accepts deny entries even when a tool is absent. Some tools are
        // registered in the seat's own scope, so retain the execution guard below.
        const legacyNames = typeof ctx.tools.definitions === 'function'
          ? new Set(ctx.tools.definitions().map(definition => definition.name))
          : null
        const restrictable = legacyNames ? memberDeny.filter(name => legacyNames.has(name)) : memberDeny
        if (restrictable.length > 0) owned.push(agent.ctx.tools.restrict({ deny: restrictable }))

        // The guard is the actual enforcement: it runs at execution time on this agent's
        // context, independent of where the tool was registered, and ordering cannot turn
        // a denial back into permission.
        const denied = new Set(memberDeny)
        owned.push(agent.ctx.tools.guard(execution => denied.has(execution.name)
          ? `会饮的与会者处于调研档，不能调用 ${execution.name}。需要实际变更时，请大人明确授权执行档。`
          : undefined))

        seatDisposers.set(agent, owned)
        return
      }
    })
    const offDisposed = ctx.on('agent/disposed', ({ agent }) => {
      chairSessions.delete(String(agent.session.header.id))
      const owned = seatDisposers.get(agent)
      if (owned === undefined) return
      seatDisposers.delete(agent)
      for (const dispose of owned) dispose()
    })
    disposers.push(offCreated, offDisposed)

    /**
     * The one implementation of role-card administration.
     *
     * Both callers share it, per the plugin guidance: the agent tool below and the
     * `symposium-roles` command the right-sidebar panel drives. Keeping one body means the
     * panel and the model cannot disagree about validation or about what "delete" touches.
     * @param action - list | read | save | delete.
     * @param cwd - the session working directory.
     * @param payload - action-specific fields.
     * @returns the operation result.
     */
    async function administerRoles(action, cwd, payload = {}) {
      const scenario = typeof payload.scenario === 'string' && payload.scenario.length > 0
        ? payload.scenario
        : undefined
      switch (action) {
        case 'config':
          return readConfig(cwd)
        case 'save-config':
          return writeConfig(cwd, payload.config ?? payload)
        case 'routes': {
          // The real picker data. A form that asks the user to type a provider name goes
          // wrong the moment the profile changes; this asks the live LLM service instead.
          // Each model carries the reasoning levels its adapter actually advertises, so the
          // panel can map them straight into a select instead of guessing names.
          const providers = []
          for (const info of ctx.llm.listProviders()) {
            let models = []
            try {
              const listed = await ctx.llm.listModels(info.id)
              models = listed.map(model => ({ id: model.id, efforts: [] }))
            } catch {
              models = []
            }
            for (const entry of models) {
              try {
                const resolved = await ctx.llm.resolveModelInfo(info.id, entry.id)
                entry.efforts = (resolved.reasoning?.efforts ?? []).map(effort => effort.id)
              } catch {
                entry.efforts = []
              }
            }
            providers.push({ id: info.id, name: info.name ?? info.id, models })
          }
          return { providers, defaultEffort: DEFAULT_REASONING_EFFORT }
        }
        case 'scenarios': {
          const { scenarios, active, diagnostics } = await loadScenarios(cwd)
          return { scenarios, active, diagnostics }
        }
        case 'list': {
          const roster = await loadRoster(cwd, scenario)
          const active = await activeScenario(cwd)
          const resolved = scenario ?? active
          const { scenarios } = await loadScenarios(cwd)
          const meta = scenarios.find(scene => scene.id === resolved)
          return {
            scenario: resolved,
            scenarioName: meta === undefined ? resolved : meta.name,
            chairInstructions: meta === undefined ? '' : meta.chairInstructions,
            flow: meta === undefined ? DEFAULT_FLOW : (meta.flow ?? DEFAULT_FLOW),
            active,
            roots: roster.roots,
            diagnostics: roster.diagnostics,
            roles: roster.roles.map(role => ({
              id: role.id,
              name: role.name ?? role.id,
              title: role.title ?? '',
              stance: role.stance ?? '',
              source: role.source,
              provider: role.route?.provider ?? '',
              model: role.route?.model ?? '',
              reasoningEffort: role.route?.reasoningEffort ?? '',
              enabled: role.enabled !== false,
              color: role.color ?? '',
              hasSkill: role.hasSkill,
            })),
          }
        }
        case 'read':
          return readRoleForEdit(cwd, String(payload.id ?? ''), scenario)
        case 'save': {
          const saved = await saveRole(ctx, cwd, payload.role ?? payload, scenario)
          return { saved: saved.id, dir: saved.dir }
        }
        case 'delete': {
          const removed = await deleteRole(cwd, String(payload.id ?? ''), scenario)
          return { deleted: removed.id, dir: removed.dir }
        }
        case 'reorder': {
          // Only write the position for each role, keeping its model configuration intact.
          const ids = Array.isArray(payload.ids) ? payload.ids.map(String) : []
          if (ids.length === 0) throw new Error('reorder 需要角色顺序列表')
          const current = (await loadRoster(cwd, scenario)).roles
          let position = 0
          for (const id of ids) {
            const role = current.find(entry => entry.id === id)
            if (role === undefined) continue
            await saveRole(ctx, cwd, {
              id,
              order: position,
            }, scenario)
            position++
          }
          return { order: ids }
        }
        case 'set-enabled': {
          const id = String(payload.id ?? '')
          const role = (await loadRoster(cwd, scenario)).roles.find(entry => entry.id === id)
          if (role === undefined) throw new Error(`没有这个角色：${id}`)
          await saveRole(ctx, cwd, {
            id,
            enabled: payload.enabled !== false,
          }, scenario)
          return { id, enabled: payload.enabled !== false }
        }
        case 'save-scenario': {
          const saved = await saveScenario(cwd, payload.scenarioMeta ?? payload)
          return { saved: saved.id, dir: saved.dir }
        }
        case 'read-scenario': {
          const { scenarios } = await loadScenarios(cwd)
          const found = scenarios.find(scene => scene.id === String(payload.id ?? ''))
          if (found === undefined) throw new Error(`没有这个场景：${String(payload.id ?? '')}`)
          return found
        }
        case 'delete-scenario': {
          const removed = await deleteScenario(cwd, String(payload.id ?? ''))
          return { deleted: removed.id, dir: removed.dir }
        }
        case 'copy-scenario': {
          const copied = await copyScenario(
            cwd,
            String(payload.id ?? ''),
            typeof payload.newId === 'string' ? payload.newId : '',
            typeof payload.newName === 'string' ? payload.newName : '',
          )
          return { copied: copied.id, name: copied.name, dir: copied.dir }
        }
        case 'activate': {
          const target = String(payload.id ?? DEFAULT_SCENARIO)
          const before = await activeScenario(cwd)
          const result = await activateScenario(cwd, target)

          // Switching scenarios inside a live conversation leaves the earlier discussion in
          // the log, which the model still sees. This boundary row is what tells the chair
          // that text belongs to the previous meeting and must not be carried forward.
          if (before !== target && payload.agent !== undefined && payload.announce === true) {
            const { scenarios } = await loadScenarios(cwd)
            const scene = scenarios.find(entry => entry.id === target)
            const label = scene === undefined ? target : scene.name
            appendRow(payload.agent, CHAIR_SOURCE, {
              text: `场景已切换为「${label}」。此前的讨论属于上一个场景，不再作为本场景的上下文；`
                + '从现在起按本场景的流程与角色进行。',
            })
          }
          return { ...result, previous: before }
        }
        default:
          throw new Error(`未知操作：${String(action)}`)
      }
    }

    disposers.push(ctx.tools.register({
      name: 'symposium_roles',
      description:
        'Administer Symposium scenarios and their role cards. Scenarios are the reusable unit: a '
        + 'scenario holds its own roles plus the extra demands it places on the facilitator, so the '
        + 'same setup can be opened in another workspace without reconfiguring. Actions: '
        + 'scenarios (list them), save-scenario, read-scenario, delete-scenario, activate (make one '
        + 'the workspace default), list (roles of one scenario), read, save, delete. Pass `scenario` '
        + 'to address a scenario other than the active one; omit it to use the active scenario.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'One of: scenarios | save-scenario | read-scenario | delete-scenario | activate | list | read | save | delete.',
          },
          scenario: {
            type: 'string',
            description: 'Scenario id to address. Omit to use the workspace active scenario.',
          },
          id: {
            type: 'string',
            description: 'Role or scenario id, depending on the action.',
          },
          role: {
            type: 'object',
            description: 'Role card fields for save: id, name, title, stance, persona, provider, model, skill.',
          },
          scenarioMeta: {
            type: 'object',
            description: 'Scenario fields for save-scenario: id, name, description, chairInstructions.',
          },
          newId: {
            type: 'string',
            description: 'copy-scenario: id for the copy. Omit to mint one.',
          },
          newName: {
            type: 'string',
            description: 'copy-scenario: display name for the copy. Omit to derive "<name> 副本".',
          },
          announce: {
            type: 'boolean',
            description: 'activate: also leave a boundary row in this conversation saying earlier discussion no longer applies.',
          },
          ids: {
            type: 'array',
            items: { type: 'string' },
            description: 'reorder: role ids in their new speaking order.',
          },
          enabled: {
            type: 'boolean',
            description: 'set-enabled: whether the role takes part in unnamed rounds.',
          },
          config: {
            type: 'object',
            description: 'Workspace settings for save-config: parallelLimit (1–16).',
          },
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object' },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      async execute(args, exec) {
        const agent = exec.agent
        if (agent === undefined) throw new Error('symposium_roles requires a calling agent')
        const cwd = agent.session?.header?.cwd
        return administerRoles(args.action, cwd, {
          id: args.id,
          role: args.role,
          scenarioMeta: args.scenarioMeta,
          scenario: args.scenario,
          config: args.config,
          newId: args.newId,
          newName: args.newName,
          ids: args.ids,
          enabled: args.enabled,
          announce: args.announce === true,
          agent,
        })
      },
    }))

    // The Client panel's only channel to the Host. A command is the documented way for a
    // plugin UI to reach Host-side work, and it keeps the panel out of the model's history.
    disposers.push(ctx.commands.register({
        name: 'symposium-roles',
        description: '会饮角色卡管理（供右侧栏面板使用）',
        input: { hint: '{"action":"list"}' },
        // The panel sends the whole payload itself, so the generic input echo would only
        // duplicate it in the session log.
        recordInput: false,
        handler: async ({ agent, rawInput }) => {
          if (!isSymposiumSession(agent?.session)) return { kind: 'error', text: '会饮配置仅在会饮模式下可用。' }
          try {
            const payload = rawInput.trim().length === 0 ? {} : JSON.parse(rawInput)
            const action = typeof payload.action === 'string' ? payload.action : 'list'
            const cwd = agent?.session?.header?.cwd
            // The agent rides along so an in-session scenario switch can leave its boundary
            // record in this conversation.
            const value = await administerRoles(action, cwd, { ...payload, agent })
            return { kind: 'success', text: JSON.stringify(value) }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            return { kind: 'error', text: message }
          }
        },
      }))

    disposers.push(ctx.tools.register({
      name: 'symposium_roster',
      description:
        'List the roles at the table for one Symposium scenario, plus the extra demands that scenario '
        + 'places on you as chair. Read it before every round: it tells you who is present, which route '
        + 'each role uses, and which scenario is active. Omit `scenario` to use the workspace active '
        + 'scenario.',
      parameters: {
        type: 'object',
        properties: {
          scenario: {
            type: 'string',
            description: 'Scenario id. Omit to use the workspace active scenario.',
          },
        },
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
          scenario: { type: 'string' },
          scenarioName: { type: 'string' },
          scenarioDir: { type: 'string' },
          chairInstructions: { type: 'string' },
          flow: {
            type: 'object',
            properties: { pattern: { type: 'string' }, advance: { type: 'string' } },
          },
          roots: { type: 'array', items: { type: 'string' } },
            roles: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  title: { type: 'string' },
                  stance: { type: 'string' },
                  source: { type: 'string' },
                  provider: { type: 'string' },
                  model: { type: 'string' },
                  enabled: { type: 'boolean' },
                  hasSkill: { type: 'boolean' },
                },
              },
            },
            diagnostics: { type: 'array', items: { type: 'string' } },
          },
        },
        render: (_args, value) => {
          const lines = [`场景：${value.scenarioName}（${value.scenario}）`]
          if (value.scenarioDir) lines.push(`场景目录：${value.scenarioDir}`)
          if (value.flow) {
            lines.push(`流程：${value.flow.pattern} · 下一轮由 ${value.flow.advance} 决定`)
          }

          if (value.chairInstructions) {
            lines.push('', '本场景对会长的额外要求：', value.chairInstructions)
          }
          if (value.roles.length === 0) {
            lines.push('', '（本场景还没有角色卡。用 symposium_roles 的 save 建立角色。）')
          } else {
            lines.push('', '与会者：')
            for (const role of value.roles) {
              const parts = [`${role.name ?? role.id} (${role.id})`]
              if (role.title) parts.push(role.title)
              if (role.stance) parts.push(`立场：${role.stance}`)
              parts.push(`模型：${role.provider && role.model ? `${role.provider}/${role.model}` : '沿用会长路由'}`)
              parts.push(`来源：${role.source === 'project' ? '项目' : '个人'}`)
              if (!role.hasSkill) parts.push('无 SKILL.md')
              if (!role.enabled) parts.push('已停用')
              lines.push(`- ${parts.join(' · ')}`)
            }
          }
          if (value.diagnostics.length > 0) {
            lines.push('', '诊断：')
            for (const line of value.diagnostics) lines.push(`- ${line}`)
          }
          return [{ type: 'text', text: lines.join('\n') }]
        },
      },
      async execute(args, exec) {
        const cwd = exec.agent?.session?.header?.cwd
        const scenario = typeof args.scenario === 'string' && args.scenario.length > 0
          ? args.scenario
          : undefined
        const resolved = scenario ?? await activeScenario(cwd)
        const { roles, roots, diagnostics } = await loadRoster(cwd, resolved)
        const { scenarios } = await loadScenarios(cwd)
        const meta = scenarios.find(scene => scene.id === resolved)
        if (scenario !== undefined && meta === undefined) throw new Error(`找不到场景「${scenario}」。省略场景参数可查询当前场景。`)
        return {
          scenario: resolved,
          scenarioName: meta === undefined ? resolved : meta.name,
          ...(meta?.dir === undefined ? {} : { scenarioDir: meta.dir }),
          chairInstructions: meta === undefined ? '' : meta.chairInstructions,
          flow: meta?.flow ?? DEFAULT_FLOW,
          roots,
          roles: roles.map(role => ({
            id: role.id,
            name: role.name ?? role.id,
            title: role.title ?? '',
            stance: role.stance ?? '',
            source: role.source,
            provider: role.route?.provider ?? '',
            model: role.route?.model ?? '',
            enabled: role.enabled !== false,
            hasSkill: role.hasSkill,
          })),
          diagnostics,
        }
      },
    }))

    disposers.push(ctx.tools.register({
      name: 'symposium_round',
      description:
        'Run the formal configured Symposium seats after symposium_roster. Use this before any generic '
        + 'delegation for a Symposium discussion or review. All seats receive the same agenda. '
        + 'Visibility controls access to earlier speeches in this round. Absent seats and their reasons '
        + 'are reported explicitly. Summarize this round for the user before starting the next one.',
      parameters: {
        type: 'object',
        properties: {
          roles: {
            type: 'array',
            items: { type: 'string' },
            description: 'Role ids for explicit invitations. Omit to use all enabled seats in the scene.',
          },
          agenda: {
            type: 'string',
            description: 'What this round asks each role to do, e.g. "给出结论 + 最强理由 + 最大不确定性".',
          },
          followUps: {
            type: 'array',
            description: 'Explicit issues to revisit in an open round. Keep the original item identifiers and cite the prior summary or evidence.',
            items: {
              type: 'object',
              required: ['round', 'itemId', 'question', 'reference'],
              additionalProperties: false,
              properties: {
                round: { type: 'integer', minimum: 1 },
                itemId: { type: 'string' },
                question: { type: 'string' },
                reference: { type: 'string' },
              },
            },
          },
          visibility: {
            type: 'string',
            description: 'How much of the earlier speeches this round each speaker may see: none | headline | full.',
          },
          round: {
            type: 'integer',
            minimum: 1,
            description: 'Round number shown in the transcript. Omission starts at 1. Pass the next number for subsequent rounds.',
          },
          scenario: {
            type: 'string',
            description: 'Scenario id whose roles speak. Omit to use the workspace active scenario.',
          },
        },
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            scenario: { type: 'string' },
            round: { type: 'number' },
            spoken: { type: 'array', items: { type: 'string' } },
            absent: { type: 'array', items: { type: 'string' } },
            absences: {
              type: 'array',
              items: {
                type: 'object',
                properties: { id: { type: 'string' }, name: { type: 'string' }, reason: { type: 'string' } },
              },
            },
          },
        },
        render: (_args, value) => [{
          type: 'text',
          text: [
            `场景「${value.scenario}」第 ${value.round} 轮：正式席位 ${value.spoken.length}/${value.spoken.length + value.absent.length} 发言。`,
            ...value.absences.map(({ name, reason }) => `- ${name}缺席：${reason}`),
            ...(value.spoken.length === 0 ? ['本轮没有正式评审意见，请说明失败原因后再重试。'] : []),
          ].join('\n'),
        }],
      },
      async execute(args, exec) {
        const agent = exec.agent
        if (agent === undefined) throw new Error('symposium_round requires a calling agent')
        const cwd = agent.session?.header?.cwd
        const scenario = args.scenario?.trim() || await activeScenario(cwd)
        const { scenarios } = await loadScenarios(cwd)
        const sceneMeta = scenarios.find(scene => scene.id === scenario)
        const { roles } = await loadRoster(cwd, scenario)
        if (roles.length === 0) {
          throw new Error(`场景「${scenario}」没有可用的角色卡。请核对当前场景与名单。`)
        }

        let wanted = roles.filter(role => role.enabled !== false)
        if (Array.isArray(args.roles) && args.roles.length > 0) {
          const requested = [...new Set(args.roles)]
          const byId = new Map(roles.map(role => [role.id, role]))
          const unknown = requested.filter(id => !byId.has(id))
          if (unknown.length > 0) throw new Error(`本场景没有这些角色：${unknown.join('、')}。请重新查看名单。`)
          wanted = requested.map(id => byId.get(id))
        }
        if (wanted.length === 0) throw new Error('本轮没有选中的角色，请核对点名或参会开关。')

        const round = Number.isInteger(args.round) ? args.round : 1
        let agenda = typeof args.agenda === 'string' ? args.agenda : undefined
        const followUps = args.followUps ?? []

        // The scenario's flow decides how much a speaker hears unless the caller overrides it
        // for this one round. That keeps one configured shape authoritative instead of every
        // call having to restate it.
        const flow = sceneMeta?.flow ?? DEFAULT_FLOW
        const visibility = args.visibility === 'none' || args.visibility === 'headline'
          || args.visibility === 'full'
          ? args.visibility
          : visibilityForFlow(flow.pattern, round)

        // The workspace setting wins over the row config: the panel is where the user can
        // see and change it, so a value edited there must actually take effect.
        const settings = await readConfig(cwd)
        const configuredLimit = settings.parallelLimit ?? parallelLimit
        // Order only means something when speakers can hear each other: a blind round is
        // parallel by nature, so the configured order is irrelevant there. A visible round
        // runs one speaker at a time, which is what makes the card order observable.
        const serial = visibility !== 'none'
        if (followUps.length > 0) {
          if (!serial) throw new Error('独立盲审不能带入前轮意见，请把复核安排到公开轮。')
          if (followUps.some(item => item.round >= round || !item.itemId.trim() || !item.question.trim() || !item.reference.trim())) {
            throw new Error('请填写有效的前轮轮号、事项编号、争议与出处。')
          }
          const items = followUps.map(item => `- 第 ${item.round} 轮 · ${item.itemId}：${item.question}（出处：${item.reference}）`)
          agenda = [agenda, '## 本轮复核事项\n' + items.join('\n'), '请沿用原事项编号，说明结论是否变化及依据。'].filter(Boolean).join('\n\n')
        }
        const effectiveLimit = serial ? 1 : configuredLimit
        const scopeLabel = { none: '盲审', headline: '前文首行可见', full: '本轮前文可见' }[visibility]

        const spoken = []
        const absent = []
        const absences = []
        const alreadySaid = []
        const progressId = typeof exec.callId === 'string' ? exec.callId : randomUUID()
        let returned = 0
        let settledCount = 0
        const progress = (currentSpeaker = '', done = false) => {
          // The inbox event exposes the state while this tool call is still running.
          appendRow(agent, PROGRESS_SOURCE, {
            text: done ? '会饮轮次派发结束。' : `第 ${round} 轮 · ${scopeLabel} · 已返回 ${returned}/${wanted.length}`,
            progress: {
              id: progressId, round, total: wanted.length, returned, settled: settledCount,
              mode: serial ? '串行' : '盲审', currentSpeaker, done,
            },
          })
        }
        const recordAbsence = (role, reason) => {
          const name = role.name ?? role.id
          absent.push(role.id)
          absences.push({ id: role.id, name, reason })
          appendRow(agent, CHAIR_SOURCE, {
            text: `（${name} 本轮缺席：${reason}）`,
            roleId: role.id,
            roleName: name,
            color: role.color,
            round,
            absent: true,
          })
        }

        // Capacity is shared with external children. Run the configured seats in
        // smaller batches when other work occupies part of the tree.
        chairSessions.add(String(agent.session.header.id))
        try {
          await dispatch()
        } finally {
          // Cancellation can dispose the parent before the final update. In that case
          // the UI also stops displaying progress when its session goes idle.
          try { progress('', true) } catch (error) { if (!exec.signal.aborted) throw error }
        }
        return { scenario, round, spoken, absent, absences }

        async function dispatch() {
          for (let offset = 0; offset < wanted.length;) {
            exec.signal.throwIfAborted()
            const { running, limit } = ctx.subagents.capacityOf(agent)
            const batchSize = Math.max(0, Math.min(effectiveLimit, limit - running, wanted.length - offset))
            if (offset === 0) {
              let mode = '并行'
              if (batchSize === 0) mode = '暂未派发（名额已满）'
              else if (wanted.length === 1) mode = '单席发言'
              else if (serial) mode = '串行'
              else if (batchSize === 1) mode = '分批独立发言（首批 1 席）'
              else if (batchSize < wanted.length) mode = `分批并行（首批 ${batchSize} 席）`
              const names = wanted.map(role => role.name ?? role.id)
              const seats = names.join(serial && batchSize > 0 ? ' → ' : ' · ')
              const lines = [`第 ${round} 轮开始 · ${mode} · ${scopeLabel}`, `邀请 ${wanted.length} 席 · ${seats}`]
              if (followUps.length) lines.push(`复核 · ${followUps.map(item => `第 ${item.round} 轮 ${item.itemId}`).join('、')}`)
              appendRow(agent, ROUND_SOURCE, { text: lines.join('\n'), round, roundPhase: 'start' })
            }
            if (batchSize === 0) {
              const reason = `子智能体名额已满（${running}/${limit}）。请等现有任务结束后重试。`
              for (const role of wanted.slice(offset)) recordAbsence(role, reason)
              break
            }
            const batch = wanted.slice(offset, offset + batchSize)
            offset += batch.length
            progress(serial ? batch[0].name ?? batch[0].id : '')

            const settled = await Promise.all(batch.map(async role => {
              try {
                const text = await askRole(ctx, agent, role, {
                  agenda,
                  alreadySaid: visibility === 'none' ? [] : alreadySaid,
                  visibility,
                  signal: exec.signal,
                  round,
                })
                if (text.trim()) returned++
                return { role, text }
              } catch (error) {
                return { role, error }
              } finally {
                settledCount++
                if (!exec.signal.aborted) progress()
              }
            }))
            exec.signal.throwIfAborted()

            for (const outcome of settled) {
              if (outcome.error !== undefined || outcome.text === undefined || outcome.text.trim().length === 0) {
                recordAbsence(outcome.role, describeFailure(outcome.error, outcome.text))
                continue
              }
              spoken.push(outcome.role.id)
              appendRow(agent, SPEECH_SOURCE, {
                text: outcome.text,
                roleId: outcome.role.id,
                roleName: outcome.role.name ?? outcome.role.id,
                roleTitle: outcome.role.title,
                color: outcome.role.color,
                round,
                provider: outcome.role.route?.provider,
                model: outcome.role.route?.model,
              })
              alreadySaid.push({
                name: outcome.role.name ?? outcome.role.id,
                text: outcome.text,
                headline: outcome.text.split(/\r?\n/).find(line => line.trim().length > 0) ?? '',
              })
            }
          }

          appendRow(agent, ROUND_SOURCE, { text: `第 ${round} 轮结束 · ${spoken.length}/${wanted.length} 发言`, round })
        }
      },
    }))

    return () => {
      for (const owned of seatDisposers.values()) {
        for (const dispose of owned) dispose()
      }
      seatDisposers.clear()
      for (const dispose of disposers) dispose()
    }
  })
}

/**
 * Append one transcript row that both the model reads and the Client renders.
 * Every field is included only when it holds a value: session events are snapshotted as
 * lossless JSON, and `undefined` is not JSON.
 * @param agent - the calling agent.
 * @param kind - the source kind identifying this row's producer.
 * @param payload - row fields the Client renderer needs.
 */
function appendRow(agent, kind, payload) {
  const source = { kind }
  for (const field of ['roleId', 'roleName', 'roleTitle', 'provider', 'model']) {
    const value = payload[field]
    if (typeof value === 'string' && value.length > 0) source[field] = value
  }
  if (typeof payload.round === 'number') source.round = payload.round
  if (payload.roundPhase === 'start') source.roundPhase = payload.roundPhase
  if (typeof payload.color === 'string' && /^#[0-9a-f]{6}$/i.test(payload.color)) source.color = payload.color
  if (payload.absent === true) source.absent = true
  if (kind === PROGRESS_SOURCE) source.progress = payload.progress

  const message = {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: formatRow(kind, payload) }],
    source,
  }
  agent.inject(message)
}

/**
 * Render the model-facing text of one row.
 * @param kind - the row's source kind.
 * @param payload - row fields.
 * @returns model-visible text.
 */
function formatRow(kind, payload) {
  if (kind !== SPEECH_SOURCE) return payload.text
  const who = payload.roleTitle
    ? `${payload.roleName}（${payload.roleTitle}）`
    : payload.roleName
  return `【第 ${payload.round} 轮】${who}：\n${payload.text}`
}

/**
 * Reduce one role failure to a short, user-facing reason.
 * An absent row is not a silent skip: the transcript must say why the seat was empty.
 * @param error - the thrown value, when the call failed.
 * @param text - the returned text, when the call succeeded but said nothing.
 * @returns one short line.
 */
function describeFailure(error, text) {
  if (error === undefined) return '没有返回内容'
  const raw = error instanceof Error ? error.message : String(error)
  return raw.split(/\r?\n/).find(line => line.trim().length > 0)?.slice(0, 160) ?? '未知原因'
}

/**
 * Pick the advertised reasoning level closest to a requested one.
 *
 * Adapters only accept the exact effort ids they advertise, so a default has to be mapped
 * onto that list rather than sent verbatim.
 * @param {object} ctx - owning context.
 * @param {string} provider - provider route id.
 * @param {string} model - model id.
 * @param {string} wanted - preferred level id, e.g. `medium`.
 * @returns {Promise<string|undefined>} an advertised level, or undefined when the model
 * advertises none (the adapter default then applies).
 */
async function nearestEffort(ctx, provider, model, wanted) {
  let efforts = []
  try {
    const resolved = await ctx.llm.resolveModelInfo(provider, model)
    efforts = (resolved.reasoning?.efforts ?? []).map(effort => effort.id)
  } catch {
    return undefined
  }
  if (efforts.length === 0) return undefined
  if (efforts.includes(wanted)) return wanted
  // Levels are advertised least-to-greatest, so the middle entry is the natural "medium".
  return efforts[Math.floor((efforts.length - 1) / 2)]
}

/**
 * Ask one role to speak, using a fresh in-process subagent.
 *
 * The activation deliberately omits `name`: subagent names are permanent within one
 * creator's catalog, so reusing a role id as the name makes the role permanently absent
 * after its first round. The runtime's `agent-N` allocation is the only reusable choice.
 *
 * It also omits `agentPreset`: the child joins the Symposium revision, and the
 * `agent/created` seat handler above turns it into a role (research tool mask) instead
 * of a chair (persona). That is what keeps the mode picker to a single entry.
 *
 * @param ctx - owning context.
 * @param parent - the facilitator agent.
 * @param role - the role card.
 * @param options - agenda, prior speeches, visibility, signal, round.
 * @returns the role's closing text, or a thrown error carrying the runtime diagnostic.
 */
async function askRole(ctx, parent, role, options) {
  const prompt = briefRole(role, options.agenda, options.alreadySaid, options.visibility)
  const agentOptions = {}
  if (role.route && typeof role.route.provider === 'string' && typeof role.route.model === 'string') {
    agentOptions.provider = role.route.provider
    agentOptions.model = role.route.model
    // A card that names no level reasons at `medium`. If the model does not advertise that
    // exact id, the adapter refuses it, so the nearest advertised level is used instead —
    // and when the model advertises nothing, the field is left to the adapter's default.
    const effort = typeof role.route.reasoningEffort === 'string' && role.route.reasoningEffort.length > 0
      ? role.route.reasoningEffort
      : await nearestEffort(ctx, role.route.provider, role.route.model, DEFAULT_REASONING_EFFORT)
    if (effort !== undefined) agentOptions.reasoningEffort = effort
  }

  const activation = await ctx.subagents.startActivation({
    provider: 'spawn',
    label: `${role.name ?? role.id} 发言`,
    prompt: [{ type: 'text', text: prompt }],
    parent,
    signal: options.signal,
    delivery: 'caller',
    ...(Object.keys(agentOptions).length > 0 ? { agentOptions } : {}),
  })

  try {
    const result = await activation.result
    const text = result.output
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('\n')
    if (text.trim().length > 0) return text
    // An empty closing message is the runtime's signal that the child's own turn failed.
    // Report the reason instead of returning '' so the absent row can say why.
    throw new Error(`子 Agent 未产出内容（结束原因：${result.stopReason ?? 'unknown'}${result.diagnostic ? `；诊断：${result.diagnostic}` : ''}）`)
  } finally {
    await activation.dispose().catch(() => {})
  }
}
