window.__ModuleLoader__.load({
  id: 'dsh-symposium',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Source kind of a role speech row; must match the Host half. */
    const SPEECH = 'symposium/speech'
    /** Source kind of a facilitator announcement row. */
    const CHAIR = 'symposium/chair'
    const ROUND = 'symposium/round'
    const PROGRESS = 'symposium/progress'
    const PROGRESS_KIND = 'symposium-round-progress'
    /** The Chat renderer key this plugin owns. */
    const KIND = 'symposium-speech'
    /** Keep the existing tab identity so saved layouts survive the npm package rename. */
    const TAB_ID = '@local/dsh-symposium/roles'
    const TAB_KIND = 'symposium-roles'
    const PRESET_ID = 'symposium'

    /**
     * Theme tokens.
     *
     * These are the names the installed theme actually publishes
     * (`--dsw-alias-label-primary`, `--dsw-alias-bg-layer-1`, `--dsw-alias-border-l1`, …).
     * An earlier revision used invented names such as `--dsw-alias-text-primary`, which
     * resolve to nothing: every border and surface silently disappeared and the panel read
     * as a wall of text.
     */
    const T = {
      bgBase: 'var(--dsw-alias-bg-base)',
      bgLayer1: 'var(--dsw-alias-bg-layer-1)',
      bgLayer2: 'var(--dsw-alias-bg-layer-2)',
      overlay: 'var(--dsw-alias-bg-overlay)',
      border1: 'var(--dsw-alias-border-l1)',
      border2: 'var(--dsw-alias-border-l2)',
      label1: 'var(--dsw-alias-label-primary)',
      label2: 'var(--dsw-alias-label-secondary)',
      brand: 'var(--dsw-alias-brand-primary)',
      error: 'var(--dsw-alias-state-error-primary)',
      success: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
    }

    const radius = { sm: '6px', md: '10px', pill: '999px' }

    // ---------------------------------------------------------------- shared primitives

    /**
     * A small rounded label used for metadata.
     * @param {object} props - `children`, optional `tone`.
     * @returns {object} React element.
     */
    function Chip(props) {
      return h('span', {
        style: {
          display: 'inline-block',
          padding: '1px 8px',
          borderRadius: radius.pill,
          border: `1px solid ${T.border1}`,
          background: T.bgLayer2,
          color: props.tone || T.label2,
          fontSize: '11px',
          lineHeight: '18px',
          whiteSpace: 'nowrap',
          maxWidth: '220px',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          verticalAlign: 'middle',
        },
      }, props.children)
    }

    /**
     * A bordered section wrapper used by the editor.
     * @param {object} props - `title`, `children`.
     * @returns {object} React element.
     */
    function Section(props) {
      return h('div', {
        style: {
          border: `1px solid ${T.border1}`,
          borderRadius: radius.md,
          background: T.bgLayer1,
          padding: '8px 10px',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
        },
      },
      h('div', { style: { fontSize: '11px', color: T.label2, letterSpacing: '0.04em' } }, props.title),
      props.children)
    }

    /**
     * A labelled control row.
     * @param {object} props - `label`, optional `hint`, `children`.
     * @returns {object} React element.
     */
    function Field(props) {
      return h('label', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
        h('span', { style: { fontSize: '12px', color: T.label2 } }, props.label),
        props.children,
        props.hint ? h('span', { style: { fontSize: '11px', color: T.label2 } }, props.hint) : null)
    }

    const inputBase = {
      width: '100%',
      boxSizing: 'border-box',
      padding: '6px 9px',
      borderRadius: radius.sm,
      border: `1px solid ${T.border1}`,
      background: T.bgBase,
      color: T.label1,
      font: 'inherit',
      fontSize: '13px',
      outline: 'none',
    }

    /**
     * A single-line input bound to a draft field.
     * @param {object} props - `value`, `onChange`, optional `placeholder`, `disabled`, `mono`.
     * @returns {object} React element.
     */
    function TextInput(props) {
      return h('input', {
        type: 'text',
        value: props.value,
        placeholder: props.placeholder,
        disabled: props.disabled,
        onChange: event => props.onChange(event.target.value),
        style: {
          ...inputBase,
          opacity: props.disabled ? 0.6 : 1,
          fontFamily: props.mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : 'inherit',
        },
      })
    }

    /**
     * A multi-line input bound to a draft field.
     * @param {object} props - `value`, `onChange`, `rows`.
     * @returns {object} React element.
     */
    function TextArea(props) {
      return h('textarea', {
        value: props.value,
        rows: props.rows || 4,
        onChange: event => props.onChange(event.target.value),
        style: { ...inputBase, resize: 'vertical', lineHeight: 1.6 },
      })
    }

    /**
     * A button in one of three visual weights.
     * @param {object} props - `children`, `onClick`, optional `tone`, `disabled`, `title`.
     * @returns {object} React element.
     */
    function Button(props) {
      const primary = props.tone === 'primary'
      const danger = props.tone === 'danger'
      return h('button', {
        type: 'button',
        title: props.title,
        disabled: props.disabled,
        onClick: props.onClick,
        style: {
          padding: primary ? '5px 14px' : '4px 10px',
          borderRadius: radius.sm,
          border: `1px solid ${primary ? 'transparent' : danger ? T.error : T.border1}`,
          background: primary ? T.brand : 'transparent',
          color: primary ? '#fff' : danger ? T.error : T.label1,
          font: 'inherit',
          fontSize: '12px',
          cursor: props.disabled ? 'default' : 'pointer',
          opacity: props.disabled ? 0.5 : 1,
          whiteSpace: 'nowrap',
        },
      }, props.children)
    }

    // ---------------------------------------------------------------- transcript rows

    /**
     * Stable hue per speaker so one role keeps its colour across rounds.
     * @param {string} text - role name.
     * @returns {number} hue in degrees.
     */
    function hueOf(text) {
      let hash = 0
      for (let index = 0; index < text.length; index++) {
        hash = (hash * 31 + text.charCodeAt(index)) | 0
      }
      return Math.abs(hash) % 360
    }

    function readableAvatarText(color) {
      if (!color) return '#fff'
      const [red, green, blue] = [1, 3, 5].map(offset => {
        const value = Number.parseInt(color.slice(offset, offset + 2), 16) / 255
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.179 ? '#000' : '#fff'
    }

    function avatarLabel(name) {
      const label = name.match(/([甲乙丙丁戊己庚辛壬癸]|[A-Z]|\d{1,2})$/u)?.[1]
      return label || [...name][0] || '席'
    }

    /**
     * Join the text blocks of one message into display text.
     * @param {unknown} content - message content blocks.
     * @returns {string} display text.
     */
    function textOf(content) {
      if (!Array.isArray(content)) return ''
      const parts = []
      for (const block of content) {
        if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
      }
      return parts.join('\n')
    }

    /**
     * One speaker row: avatar, speaker line, and the speech body.
     * @param {object} props - `conversation.chat.node` slot props.
     * @returns {object} React element.
     */
    function SpeechRow(props) {
      const node = props.node || {}
      const data = node.data || {}
      if (data.isRound) {
        const [title, ...seats] = data.text.split('\n')
        const isStart = data.roundPhase === 'start'
        return h('div', {
          style: {
            borderTop: `1px solid ${T.border1}`,
            color: T.label2,
            fontSize: '12px',
            lineHeight: 1.5,
            padding: isStart ? '10px 4px 4px' : '8px 4px 0',
            textAlign: isStart ? 'left' : 'center',
            overflowWrap: 'anywhere',
          },
        }, h('div', { style: isStart ? { color: T.label1, fontWeight: 600 } : undefined }, title),
        ...seats.map((line, index) => h('div', { key: index, style: { marginTop: '3px' } }, line)))
      }
      const name = data.roleName || data.roleId || '与会者'
      const absent = data.absent === true
      const route = data.provider && data.model ? `${data.provider}/${data.model}` : ''
      // The model-facing text repeats the speaker and round header; drop that prefix from
      // the body so the card does not say it twice.
      const raw = data.text || textOf(data.content)
      const body = raw.replace(/^【第 \d+ 轮】[^\n]*\n?/, '')

      return h('div', {
        style: { display: 'flex', gap: '10px', padding: '10px 4px', alignItems: 'flex-start' },
        'data-symposium-role': data.roleId || '',
      },
      h('div', {
        'aria-hidden': true,
        style: {
          flex: '0 0 28px',
          width: '28px',
          height: '28px',
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '13px',
          fontWeight: 600,
          lineHeight: 1,
          color: readableAvatarText(data.color),
          background: data.color || `hsl(${hueOf(name)} 42% 38%)`,
          userSelect: 'none',
        },
      }, avatarLabel(name)),
      h('div', { style: { minWidth: 0, maxWidth: '100%' } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
          h('span', { style: { fontSize: '13px', fontWeight: 600, color: T.label1 } }, name),
          data.roleTitle ? h(Chip, null, data.roleTitle) : null,
          data.round ? h(Chip, null, `第 ${data.round} 轮`) : null,
          route ? h(Chip, null, route) : null),
        absent
          ? h('div', { style: { marginTop: '4px', fontSize: '12px', fontStyle: 'italic', color: T.label2 } },
            body || '本轮缺席')
          : h('div', {
            style: {
              width: 'fit-content', boxSizing: 'border-box', maxWidth: '100%',
              marginTop: '4px', padding: '9px 12px',
              background: data.color ? `color-mix(in srgb, ${data.color} 9%, ${T.bgLayer1})` : T.bgLayer1,
              border: `1px solid ${T.border1}`, borderRadius: '4px 12px 12px',
              fontSize: '14px',
              lineHeight: 1.7,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              color: T.label1,
            },
          }, body)))
    }

    // ---------------------------------------------------------------- convening hint

    /**
     * Read the session's preset from the projection, tolerating an unavailable hook.
     * @param {object} props - slot props.
     * @returns {string|undefined} the preset id, or undefined when unreadable.
     */
    function readPreset(props) {
      try {
        const value = typeof props.useProjection === 'function' ? props.useProjection('agentPreset') : undefined
        return typeof value === 'string' ? value : undefined
      } catch {
        return undefined
      }
    }

    // Gate the whole subtree, including effects, on the receiving session's mode.
    function inSymposium(Component) {
      return function SymposiumOnly(props) {
        return readPreset(props) === PRESET_ID ? h(Component, { ...props, key: props.sessionId }) : null
      }
    }

    function progressMessage(event) {
      const message = event.type === 'agent/inbox/spliced'
        ? event.data.inserted?.find(item => item.source?.kind === PROGRESS)
        : event.type === 'user/message' && event.data.source?.kind === PROGRESS ? event.data : null
      return message?.source?.progress
    }

    function RoundProgress({ node, useSession }) {
      const running = useSession(state => state.running)
      if (!running || node.location?.turn?.status === 'closed') return null
      const { round, mode, returned, settled, total, currentSpeaker } = node.data
      return h('div', {
        role: 'status', 'aria-live': 'polite', 'data-symposium-progress': '',
        style: { color: T.label2, fontSize: '12px', padding: '6px 4px' },
      }, h('span', null, `第 ${round} 轮 · ${mode} · 已返回 ${returned}/${total}${currentSpeaker ? ` · ${currentSpeaker}正在发言` : ''}`),
      h('progress', {
        max: total, value: settled, 'aria-label': '评审席位处理进度',
        style: { display: 'block', width: 'min(100%, 180px)', marginTop: '5px', height: '5px', accentColor: T.brand },
      }))
    }

    function ChairCardStyle({ turn, seq, useChat }) {
      const id = React.useId().replace(/[^\w-]/g, '')
      const nodeKey = useChat(snapshot => {
        if (!Number.isSafeInteger(turn?.turn)) return undefined
        for (const key of snapshot.locations.getTurn(turn.turn)) {
          const node = snapshot.nodes.get(key)
          if (node?.kind === 'assistant-step' && node.data.finalNode?.seq === seq) return key
        }
        return undefined
      })
      if (typeof nodeKey !== 'string' || !globalThis.CSS?.escape) return null
      // The marker comes from this Chat's turn-tail slot. Scope the style to the
      // closing reply in that transcript and keep native Markdown and actions.
      const scope = `[data-chat-flow]:has([data-symposium-chair-marker="${id}"])`
      const row = `${scope} [data-chat-node-key="${CSS.escape(nodeKey)}"]:not([data-chat-group-part="reasoning"])`
      return h('style', { 'data-symposium-chair-marker': id }, `
        ${row} { position:relative; padding-inline-start:38px; min-width:0; }
        ${row}::before { content:'会'; position:absolute; inset-inline-start:0; inset-block-start:5px;
          display:grid; place-items:center; width:28px; height:28px; border-radius:50%;
          background:${T.bgLayer2}; color:${T.label1}; border:1px solid ${T.border1}; font-size:13px; font-weight:600; }
        ${row} > :first-child { box-sizing:border-box; padding:10px 12px; border-radius:4px 12px 12px;
          background:${T.bgLayer1}; border:1px solid ${T.border1}; min-width:0; max-width:100%; overflow-x:auto; }
        @media (max-width: 600px) {
          ${row} { padding-inline-start:32px; }
          ${row}::before { width:24px; height:24px; }
          ${row} > :first-child { padding:8px; }
        }
      `)
    }

    /**
     * The convening hint above the composer: a status line, never an editable template.
     * @param {object} props - composer dock slot props.
     * @returns {object|null} React element, or null outside Symposium.
     */
    function SessionHint(props) {
      const [state, setState] = React.useState(null)
      const [failed, setFailed] = React.useState(false)
      // Same reasoning as the panel: hold the injected caller in a ref so a fresh props
      // object cannot re-trigger the fetch on every render.
      const callerRef = React.useRef(props.symposium)
      callerRef.current = props.symposium

      React.useEffect(() => {
        const caller = callerRef.current
        if (!caller || typeof caller.call !== 'function') return undefined
        let request = 0
        const refresh = () => {
          const current = ++request
          caller.call({ action: 'list' })
            .then(value => {
              if (request === current) { setState(value); setFailed(false) }
            })
            .catch(() => { if (request === current) setFailed(true) })
        }
        const unsubscribe = caller.subscribe?.(refresh)
        refresh()
        return () => { request++; unsubscribe?.() }
      }, [])

      const count = state === null ? undefined : state.roles.filter(role => role.enabled !== false).length
      const scene = state === null ? '' : `场景「${state.scenarioName}」· `
      const text = failed ? '会饮配置读取失败，可打开面板重试。' : count === undefined
        ? '会饮：正在读取配置…'
        : count === 0
          ? `会饮：${scene}暂无启用角色。`
          : `会饮：${scene}${count} 位角色已就位。直接说议题与成功判据就能开始。`
      const tone = failed || count === 0 ? T.warn : T.label2

      return h('div', {
        style: {
          display: 'flex',
          gap: '10px',
          alignItems: 'center',
          padding: '4px 2px 8px',
          fontSize: '12px',
          color: tone,
        },
      },
      h('span', { style: { flex: '1 1 auto', minWidth: 0, lineHeight: 1.5 } }, text),
      h(Button, { onClick: () => { try { props.openRoles() } catch { /* sidebar not ready */ } } }, '会饮配置'))
    }

    // ---------------------------------------------------------------- role panel

    // Blank id means "new card": the Host mints one when the form is saved.
    const EMPTY_DRAFT = { id: '', name: '', provider: '', model: '', skill: '' }

    /**
     * One role row: identity on top, metadata chips, stance, then actions.
     * @param {object} props - `role`, `busy`, `onEdit`, `onDelete`.
     * @returns {object} React element.
     */
    function RoleCard(props) {
      const role = props.role
      const [confirming, setConfirming] = React.useState(false)
      React.useEffect(() => {
        if (!confirming) return undefined
        const timer = setTimeout(() => setConfirming(false), 4000)
        return () => clearTimeout(timer)
      }, [confirming])

      return h('div', {
        style: {
          border: `1px solid ${T.border1}`,
          borderRadius: radius.md,
          background: T.bgLayer1,
          padding: '10px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
        // Speaker tint: the same colour the transcript avatar uses.
        h('span', {
          style: {
            width: '10px', height: '10px', borderRadius: '50%', flex: '0 0 auto',
            background: role.color || `hsl(${hueOf(role.name || role.id)} 42% 46%)`,
            opacity: role.enabled === false ? 0.35 : 1,
          },
        }),
        h('span', {
          style: {
            fontSize: '14px', fontWeight: 600,
            color: role.enabled === false ? T.label2 : T.label1,
          },
        }, role.name),
        role.enabled === false ? h(Chip, null, '已停用') : null,
        h('span', { style: { flex: '1 1 auto' } }),
        // Order only matters for serial rounds, but moving a card is cheap and reversible.
        h(Button, { disabled: props.busy || props.isFirst, onClick: () => props.onMove(role.id, -1) }, '↑'),
        h(Button, { disabled: props.busy || props.isLast, onClick: () => props.onMove(role.id, 1) }, '↓'),
        h(Button, {
          disabled: props.busy,
          onClick: () => props.onToggle(role.id, role.enabled === false),
        }, role.enabled === false ? '启用' : '停用'),
        h(Button, {
          disabled: props.busy,
          onClick: () => props.onEdit(role.id),
        }, '编辑'),
        confirming
          ? h(Button, {
            tone: 'danger',
            disabled: props.busy,
            onClick: () => { setConfirming(false); props.onDelete(role.id) },
          }, '确认删除')
          : h(Button, {
            tone: 'danger',
            disabled: props.busy,
            onClick: () => setConfirming(true),
          }, '删除')),

      h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
        h(Chip, null, role.id),
        h(Chip, null, role.provider && role.model ? `${role.provider} / ${role.model}` : '沿用会长路由'),
        h(Chip, null, role.source === 'project' ? '项目角色' : '个人角色'),
        role.hasSkill ? h(Chip, { tone: T.success }, '有手册') : null))
    }

    /**
     * Provider + model pickers backed by the live route catalogue.
     *
     * Typing a provider name by hand is how a role silently ends up on a route that does not
     * exist; the options here come from the Host's own LLM service, so choosing is bounded
     * to what this installation can actually serve.
     * @param {object} props - `provider`, `model`, `routes`, `busy`, `onChange`.
     * @returns {object} React element.
     */
    function RoutePicker(props) {
      const routes = props.routes
      const providers = routes === null ? [] : routes
      const known = providers.find(entry => entry.id === props.provider)
      // Each model carries the reasoning levels its adapter advertises.
      const models = known === undefined ? [] : (known.models || [])
      const modelIds = models.map(entry => entry.id)
      // A saved value the live catalogue no longer lists stays selectable, so opening an old
      // card cannot silently rewrite its route.
      const modelOptions = props.model !== '' && !modelIds.includes(props.model)
        ? [props.model, ...modelIds]
        : modelIds

      const selectStyle = { ...inputBase, cursor: props.busy ? 'default' : 'pointer' }
      // Provider and model are one choice: the provider decides the model list, and
      // "follow the chair" means there is no separate model to pick at all.
      const inherits = props.provider === ''

      return h('div', {
        style: {
          display: 'grid',
          // Two columns when a model is actually chosen; one when following the chair.
          gridTemplateColumns: inherits ? '1fr' : '1fr 1fr',
          gap: '8px',
        },
      },
      h(Field, { label: '渠道' },
        h('select', {
          style: selectStyle,
          value: props.provider,
          disabled: props.busy,
          onChange: (event) => {
            const nextProvider = event.target.value
            if (nextProvider === '') {
              props.onChange('', '')
              return
            }
            // Provider and model are one choice, so picking a provider selects its first
            // listed model instead of leaving an empty "choose a model" step behind.
            const listed = (providers.find(entry => entry.id === nextProvider) || { models: [] }).models
            props.onChange(nextProvider, listed[0]?.id ?? '')
          },
        },
        h('option', { value: '' }, '跟随会长（主对话）'),
        ...providers.map(entry => h('option', { key: entry.id, value: entry.id }, entry.name)))),
      inherits
        ? null
        : h(Field, { label: '模型' },
          modelOptions.length === 0
            ? h(TextInput, {
              value: props.model,
              mono: true,
              disabled: props.busy,
              placeholder: '手动填写',
              onChange: value => props.onChange(props.provider, value),
            })
            : h('select', {
              style: selectStyle,
              value: props.model,
              disabled: props.busy,
              onChange: event => props.onChange(props.provider, event.target.value),
            },
            ...modelOptions.map(id => h('option', { key: id, value: id }, id)))))
    }

    /**
     * The editor form for one card, split into Bordered sections.
     * @param {object} props - `draft`, `busy`, `routes`, `onChange`, `onSave`, `onCancel`.
     * @returns {object} React element.
     */
    function RoleEditor(props) {
      const draft = props.draft
      const set = (field) => (value) => props.onChange({ ...draft, [field]: value })

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h(Section, { title: '角色' },
          // The id is minted by the Host on save, so creating and editing show the same one
          // field. A user naming a directory was never a decision worth asking for.
          h(Field, { label: '名字' }, h(TextInput, {
            value: draft.name, placeholder: '角色名', onChange: set('name'),
          }))),

        h(Section, { title: '模型' },
          h(RoutePicker, {
            provider: draft.provider,
            model: draft.model,
            routes: props.routes,
            busy: props.busy,
            onChange: (provider, model) => {
              if (provider === draft.provider && model === draft.model) return
              const efforts = effortsFor(props.routes, provider, model)
              const reasoningEffort = efforts.includes(draft.reasoningEffort) ? draft.reasoningEffort : ''
              props.onChange({ ...draft, provider, model, reasoningEffort })
            },
          }),
          h(ReasoningPicker, {
            efforts: effortsFor(props.routes, draft.provider, draft.model),
            value: draft.reasoningEffort || '',
            busy: props.busy,
            onChange: value => props.onChange({ ...draft, reasoningEffort: value }),
          })),

        h(Section, { title: '外观' },
          h(Field, { label: '头像颜色' }, h(ColorPicker, {
            value: draft.color || '',
            busy: props.busy,
            onChange: value => props.onChange({ ...draft, color: value }),
          }))),

        h(Section, { title: '参会' },
          h(Field, { label: '参与不带名字的轮次' }, h('label', {
            style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px' },
          },
          h('input', {
            type: 'checkbox',
            checked: draft.enabled !== false,
            disabled: props.busy,
            onChange: event => props.onChange({ ...draft, enabled: event.target.checked }),
          }),
          draft.enabled === false ? '已停用' : '已参与'))),

        h(Section, { title: '工作手册' },
          h(TextArea, {
            value: draft.skill,
            rows: 6,
            onChange: set('skill'),
          })))
    }

    /** Avatar tints offered by the colour picker. */
    const ROLE_COLORS = ['#6a9fd8', '#d98a6a', '#7fbf7f', '#b58ad9', '#d9b45a', '#d96a8a', '#5abfc4']

    /**
     * Advertised reasoning levels for one route.
     * @param {object|null} routes - provider catalogue from the Host.
     * @param {string} provider - route id.
     * @param {string} model - model id.
     * @returns {string[]} level ids, empty when the model advertises none.
     */
    function effortsFor(routes, provider, model) {
      if (!Array.isArray(routes)) return []
      const route = routes.find(entry => entry.id === provider)
      if (route === undefined) return []
      const found = (route.models || []).find(entry => entry.id === model)
      return found === undefined ? [] : (found.efforts || [])
    }

    /**
     * Reasoning-level select, driven by what the model actually advertises.
     * @param {object} props - `efforts`, `value`, `busy`, `onChange`.
     * @returns {object|null} React element, or null when the model exposes no levels.
     */
    function ReasoningPicker(props) {
      const efforts = props.efforts
      if (efforts.length === 0) return null
      // Mirror the Host's default selection when the adapter has no medium setting.
      const defaultEffort = efforts.includes('medium') ? 'medium' : efforts[Math.floor((efforts.length - 1) / 2)]
      const options = props.value && !efforts.includes(props.value) ? [props.value, ...efforts] : efforts
      return h(Field, { label: '思考力度' },
        h('select', {
          style: { ...inputBase, cursor: props.busy ? 'default' : 'pointer' },
          value: props.value,
          disabled: props.busy,
          onChange: event => props.onChange(event.target.value),
        },
        h('option', { value: '' }, `默认（${defaultEffort}）`),
        ...options.map(id => h('option', { key: id, value: id }, efforts.includes(id) ? id : `${id}（旧档位）`))))
    }

    /**
     * A row of colour swatches for the speaker's avatar.
     * @param {object} props - `value`, `busy`, `onChange`.
     * @returns {object} React element.
     */
    function ColorPicker(props) {
      const options = props.value === '' ? ROLE_COLORS : [props.value, ...ROLE_COLORS.filter(c => c !== props.value)]
      return h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
        ...options.map(color => h('button', {
          key: color,
          type: 'button',
          title: color,
          disabled: props.busy,
          onClick: () => props.onChange(color),
          style: {
            width: '22px',
            height: '22px',
            borderRadius: '50%',
            cursor: 'pointer',
            background: color,
            border: props.value === color ? `2px solid ${T.label1}` : `1px solid ${T.border1}`,
          },
        })))
    }

    /**
     * A blocking confirmation over the panel.
     *
     * Scenario deletion removes role cards and the chair's demands together, which cannot be
     * undone from this UI, so the action always passes through this dialog.
     * @param {object} props - `title`, `message`, `confirmLabel`, `busy`, `onConfirm`, `onCancel`.
     * @returns {object} React element.
     */
    function ConfirmDialog(props) {
      return h('div', {
        style: {
          position: 'absolute',
          inset: 0,
          zIndex: 10,
          background: 'rgba(0, 0, 0, 0.35)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '16px',
        },
        onClick: props.busy ? undefined : props.onCancel,
      },
      h('div', {
        style: {
          width: '100%',
          maxWidth: '320px',
          border: `1px solid ${T.border1}`,
          borderRadius: radius.md,
          background: T.overlay,
          padding: '14px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          boxShadow: '0 12px 32px rgba(0,0,0,0.28)',
        },
        onClick: event => event.stopPropagation(),
      },
      h('div', { style: { fontSize: '14px', fontWeight: 600, color: T.label1 } }, props.title),
      h('div', { style: { fontSize: '12px', lineHeight: 1.7, color: T.label2, whiteSpace: 'pre-wrap' } }, props.message),
      h('div', { style: { display: 'flex', gap: '8px', justifyContent: 'flex-end' } },
        h(Button, { disabled: props.busy, onClick: props.onCancel }, '取消'),
        h(Button, { tone: 'danger', disabled: props.busy, onClick: props.onConfirm }, props.confirmLabel || '删除'))))
    }

    /**
     * A modal editor: the panel's forms open over the list instead of pushing it down.
     *
     * Every editor (flow, chair, role, scenario) uses this frame, so editing never reflows
     * the page and never leaves a half-filled form squeezing the cards below it.
     * @param {object} props - `title`, `children`, `busy`, `saveLabel`, `onSave`, `onCancel`.
     * @returns {object} React element.
     */
    function Modal(props) {
      return h('div', {
        style: {
          position: 'absolute',
          inset: 0,
          zIndex: 10,
          background: 'rgba(0, 0, 0, 0.35)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '16px',
        },
        onClick: props.busy ? undefined : props.onCancel,
      },
      h('div', {
        style: {
          width: '100%',
          maxWidth: '420px',
          maxHeight: '100%',
          border: `1px solid ${T.border1}`,
          borderRadius: radius.md,
          background: T.overlay,
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 12px 32px rgba(0,0,0,0.28)',
          overflow: 'hidden',
        },
        onClick: event => event.stopPropagation(),
      },
      h('div', {
        style: {
          padding: '12px 14px',
          borderBottom: `1px solid ${T.border1}`,
          fontSize: '14px',
          fontWeight: 600,
          color: T.label1,
        },
      }, props.title),
      h('div', {
        style: {
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          overflowY: 'auto',
        },
      }, props.children),
      h('div', {
        style: {
          padding: '10px 14px',
          borderTop: `1px solid ${T.border1}`,
          display: 'flex',
          gap: '8px',
          justifyContent: 'flex-end',
        },
      },
      h(Button, { disabled: props.busy, onClick: props.onCancel }, '取消'),
      h(Button, { tone: 'primary', disabled: props.busy, onClick: props.onSave }, props.saveLabel || '保存'))))
    }

    /**
     * The role management panel body.
     * @param {object} props - slot props including the injected `symposium` caller.
     * @returns {object} React element.
     */
    /**
     * A scenario row: the reusable unit, with its role count and chair demands.
     * @param {object} props - `scene`, `active`, `busy`, `onOpen`, `onActivate`, `onDelete`.
     * @returns {object} React element.
     */
    function ScenarioCard(props) {
      const scene = props.scene
      // One line, one job: the name, how a round runs, how many seats there are, and the
      // actions pinned to the right edge. Anything else on this row is noise at this level.
      const pattern = FLOW_PATTERNS.find(entry => entry.id === (scene.flow && scene.flow.pattern)) || FLOW_PATTERNS[2]
      const advance = FLOW_ADVANCE.find(entry => entry.id === (scene.flow && scene.flow.advance)) || FLOW_ADVANCE[1]

      return h('div', {
        style: {
          border: `1px solid ${props.active ? T.brand : T.border1}`,
          borderRadius: radius.md,
          background: T.bgLayer1,
          padding: '10px 12px',
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
        h('div', {
          style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', flex: '1 1 auto', minWidth: 0 },
        },
        h('span', { style: { fontSize: '14px', fontWeight: 600, color: T.label1 } }, scene.name),
        h(Chip, null, pattern.label),
        h(Chip, null, advance.label),
        // Seat count includes the chair, because that is how many voices the meeting has.
        h(Chip, null, `${scene.roleCount + 1} 个席位`)),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flex: '0 0 auto' } },
          h(Button, { disabled: props.busy, onClick: () => props.onOpen(scene.id) }, '打开'),
          // Copy lives here rather than inside the scenario: duplicating is a list-level
          // action, and it is the only way to reuse a configured scenario.
          h(Button, { disabled: props.busy, onClick: () => props.onCopy(scene) }, '复制'),
          props.active
            ? h('span', {
              style: {
                padding: '4px 10px',
                borderRadius: radius.sm,
                border: `1px solid ${T.brand}`,
                color: T.brand,
                fontSize: '12px',
                whiteSpace: 'nowrap',
              },
            }, '当前场景')
            : h(Button, { disabled: props.busy, onClick: () => props.onActivate(scene.id) }, '设为当前'),
          // Deleting a scenario throws away roles and chair demands, so the click opens a
          // confirmation rather than acting on the card itself.
          h(Button, { tone: 'danger', disabled: props.busy, onClick: () => props.onDelete(scene) }, '删除'))))
    }

    /**
     * The copy dialog: name the copy, then let the Host duplicate the scenario and its roles.
     * @param {object} props - `draft` (null when closed), `busy`, `onChange`, `onSave`, `onCancel`.
     * @returns {object|null} React element, or null while closed.
     */
    function CopyScenarioDialog(props) {
      if (props.draft === null || props.draft === undefined) return null
      return h(Modal, {
        title: '复制为新场景',
        saveLabel: '复制',
        busy: props.busy,
        onSave: props.onSave,
        onCancel: props.onCancel,
      },
      h(Section, { title: '副本' },
        h(Field, { label: '新场景名字' }, h(TextInput, {
          value: props.draft.name,
          placeholder: '代码审核 副本',
          onChange: value => props.onChange({ ...props.draft, name: value }),
        })),
        h('div', { style: { fontSize: '11px', color: T.label2, lineHeight: 1.6 } },
          '角色卡会一起复制，之后两边独立改动。')))
    }

    /**
     * The scenario name editor.
     *
     * Only the name: the id is a directory name the Host mints, the description and the
     * chair's demands have their own homes, and renaming is the only thing this dialog is
     * for.
     * @param {object} props - `draft`, `busy`, `onChange`, `onSave`, `onCancel`.
     * @returns {object} React element.
     */
    function ScenarioEditor(props) {
      const draft = props.draft
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h(Section, { title: '名字' },
          h(TextInput, {
            value: draft.name, placeholder: '代码质量审核',
            onChange: value => props.onChange({ ...draft, name: value }),
          })))
    }

    /**
     * Read the session's current model from the projection, tolerating an unavailable hook.
     * @param {object} props - slot props.
     * @returns {string} `provider/model`, or '' when unreadable.
     */
    function readSessionModel(props) {
      try {
        if (typeof props.useProjection !== 'function') return ''
        const value = props.useProjection('modelSelection')
        const selection = value === null || value === undefined
          ? undefined
          : (value.pending || value.lastUsed)
        if (!selection || typeof selection.provider !== 'string' || typeof selection.model !== 'string') return ''
        return `${selection.provider}/${selection.model}`
      } catch {
        return ''
      }
    }

    /**
     * Workspace-wide settings, shown above the scenario list.
     *
     * Only the round parallelism lives here. Anything else that looked configurable was
     * either owned by a shipped settings page already or had no effect the user could
     * observe, and an inert control is worse than no control.
     * @param {object} props - `config`, `busy`, `onChange`, `onSave`.
     * @returns {object} React element.
     */
    function GlobalSettings(props) {
      const config = props.config
      return h(Section, { title: '会饮' },
        h(Field, {
          label: '一轮的并行上限',
          hint: '同时发言的人数上限（1–16），留空为 4',
        }, h(TextInput, {
          value: config.parallelLimit === null || config.parallelLimit === undefined
            ? ''
            : String(config.parallelLimit),
          placeholder: '4',
          disabled: props.busy,
          onChange: value => props.onChange({ ...config, parallelLimit: value === '' ? null : Number(value) }),
        })),
        h('div', { style: { display: 'flex', gap: '8px', justifyContent: 'flex-end' } },
          h(Button, { tone: 'primary', disabled: props.busy, onClick: props.onSave }, '保存')))
    }

    /**
     * The chair seat, listed beside the roles because it is one of the meeting's seats.
     *
     * It shows exactly what a role card shows — name, role chips, an edit button — and no
     * preview of its instructions: the chair's extra demands are edited, not read here.
     * @param {object} props - `sessionModel`, `busy`, `onEdit`.
     * @returns {object} React element.
     */
    function ChairCard(props) {
      return h('div', {
        style: {
          border: `1px solid ${T.border1}`,
          borderRadius: radius.md,
          background: T.bgLayer1,
          padding: '10px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
        h('span', { style: { fontSize: '14px', fontWeight: 600, color: T.label1 } }, '会长'),
        h('span', { style: { flex: '1 1 auto' } }),
        h(Button, { disabled: props.busy, onClick: props.onEdit }, '编辑')),
      h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
        h(Chip, { tone: T.brand }, '主持'),
        h(Chip, null, `跟随主对话框${props.sessionModel ? `（${props.sessionModel}）` : ''}`)))
    }

    /**
     * The chair seat editor: its extra demands and its model.
     * @param {object} props - `draft`, `sessionModel`, `busy`, `onChange`, `onSave`, `onCancel`.
     * @returns {object} React element.
     */
    function ChairEditor(props) {
      const draft = props.draft
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h(Section, { title: '本场景对会长的额外要求' },
          h(Field, {
            label: '本场景专属；不能覆盖「决议必须大人批准」',
            hint: '例如：先跑 lint；意见必须带行号',
          }, h(TextArea, {
            value: draft.chairInstructions,
            rows: 8,
            onChange: value => props.onChange({ ...draft, chairInstructions: value }),
          }))),

        h(Section, { title: '会长模型' },
          h('div', { style: { fontSize: '12px', lineHeight: 1.6, color: T.label1 } },
            props.sessionModel ? `跟随主对话框：${props.sessionModel}` : '跟随主对话框的模型'),
          h('div', { style: { fontSize: '11px', color: T.label2 } },
            '固定跟随当前对话，不可修改。')))
    }

    /** Flow patterns, named for what the user gets rather than for the mechanism. */
    const FLOW_PATTERNS = [
      { id: 'blind', label: '盲评', hint: '同时各说各的，互相看不见' },
      { id: 'roundtable', label: '圆桌', hint: '轮流发言，可读本轮已发言的全文' },
      { id: 'blind-then-open', label: '先盲后明', hint: '首轮独立发言，后续轮次可读同轮前文' },
      { id: 'cross-exam', label: '质询', hint: '轮流发言，可读本轮前文的首行' },
      { id: 'wrap-up', label: '收束', hint: '轮流发言，可读本轮前文的首行' },
    ]

    /** Who decides the next speaker. */
    const FLOW_ADVANCE = [
      { id: 'manual', label: '我点名' },
      { id: 'chair', label: '会长点名' },
      { id: 'round', label: '按名单轮转' },
    ]

    /**
     * Flow summary card: the meeting's shape, not its people.
     * @param {object} props - `flow`, `busy`, `onEdit`.
     * @returns {object} React element.
     */
    function FlowCard(props) {
      const pattern = FLOW_PATTERNS.find(entry => entry.id === props.flow.pattern) || FLOW_PATTERNS[2]
      const advance = FLOW_ADVANCE.find(entry => entry.id === props.flow.advance) || FLOW_ADVANCE[1]
      return h('div', {
        style: {
          border: `1px solid ${T.border1}`,
          borderRadius: radius.md,
          background: T.bgLayer1,
          padding: '10px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
        h('span', { style: { fontSize: '14px', fontWeight: 600, color: T.label1 } }, '流程'),
        h(Chip, { tone: T.brand }, pattern.label),
        h(Chip, null, advance.label),
        h('span', { style: { flex: '1 1 auto' } }),
        h(Button, { disabled: props.busy, onClick: props.onEdit }, '编辑')),
      h('div', { style: { fontSize: '12px', color: T.label2 } }, pattern.hint))
    }

    /**
     * Flow editor: the two axes that decide how a round runs.
     * @param {object} props - `draft`, `busy`, `onChange`, `onSave`, `onCancel`.
     * @returns {object} React element.
     */
    function FlowEditor(props) {
      const draft = props.draft
      const selectStyle = { ...inputBase, cursor: props.busy ? 'default' : 'pointer' }
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h(Section, { title: '发言方式' },
          h(Field, { label: '一轮里怎么发言' },
            h('select', {
              style: selectStyle,
              value: draft.pattern,
              disabled: props.busy,
              onChange: event => props.onChange({ ...draft, pattern: event.target.value }),
            }, ...FLOW_PATTERNS.map(entry => h('option', { key: entry.id, value: entry.id }, `${entry.label} — ${entry.hint}`))))),
        h(Section, { title: '推进方式' },
          h(Field, { label: '谁决定下一位' },
            h('select', {
              style: selectStyle,
              value: draft.advance,
              disabled: props.busy,
              onChange: event => props.onChange({ ...draft, advance: event.target.value }),
            }, ...FLOW_ADVANCE.map(entry => h('option', { key: entry.id, value: entry.id }, entry.label))))))
    }

    /**
     * A named group inside the scenario view: the two things a scenario configures are its
     * flow and its roles, so each gets a heading instead of a pile of loose cards.
     * @param {object} props - `title`, optional `action`, `children`.
     * @returns {object} React element.
     */
    function Group(props) {
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h('div', {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            paddingBottom: '6px',
            borderBottom: `1px solid ${T.border1}`,
          },
        },
        h('span', { style: { fontSize: '13px', fontWeight: 600, letterSpacing: '0.06em', color: T.label2 } },
          props.title),
        h('span', { style: { flex: '1 1 auto' } }),
        props.action || null),
        props.children)
    }

    /**
     * The role management panel: scenario list first, then one scenario's chairs and roles.
     * @param {object} props - slot props including the injected `symposium` caller.
     * @returns {object} React element.
     */
    function RolesPanel(props) {
      // The injected caller is read through a ref instead of being captured by every
      // callback's dependency list. The slot framework may hand a fresh props object on each
      // render; depending on its identity made the loaders re-run on every render, which
      // re-set state, which rendered again — an endless refetch that leaves the second level
      // permanently blank.
      const callerRef = React.useRef(props.symposium)
      callerRef.current = props.symposium

      const [scenes, setScenes] = React.useState(null)
      const [active, setActive] = React.useState('default')
      const [openScene, setOpenScene] = React.useState(null)
      const [list, setList] = React.useState(null)
      const [draft, setDraft] = React.useState(null)
      const [chairDraft, setChairDraft] = React.useState(null)
      const [flowDraft, setFlowDraft] = React.useState(null)
      const [pendingDelete, setPendingDelete] = React.useState(null)
      const [copyDraft, setCopyDraft] = React.useState(null)
      const [routes, setRoutes] = React.useState(null)
      const [settings, setSettings] = React.useState(null)

      const [showSettings, setShowSettings] = React.useState(false)
      const [sceneDraft, setSceneDraft] = React.useState(null)
      const [error, setError] = React.useState('')
      const [busy, setBusy] = React.useState(false)

      const call = React.useCallback((payload) => callerRef.current.call(payload), [])

      // Called unconditionally on every render. Reading it only in the scenario view made
      // React see a different hook count after the first render ("Rendered more hooks than
      // during the previous render"), which threw and left the whole slot blank.
      const sessionModel = readSessionModel(props)

      const run = React.useCallback(async (payload) => {
        setBusy(true)
        setError('')
        try {
          return await call(payload)
        } catch (failure) {
          setError(failure && failure.message ? failure.message : String(failure))
          return null
        } finally {
          setBusy(false)
        }
      }, [call])

      const loadScenes = React.useCallback(async () => {
        const value = await run({ action: 'scenarios' })
        if (value) {
          setScenes(value.scenarios)
          setActive(value.active)
        }
      }, [run])

      const loadRoles = React.useCallback(async (scenario) => {
        const value = await run({ action: 'list', scenario })
        if (value) setList(value)
      }, [run])

      React.useEffect(() => { void loadScenes() }, [loadScenes])
      React.useEffect(() => {
        if (openScene !== null) void loadRoles(openScene)
      }, [openScene, loadRoles])
      // The picker data is installation-wide, so it is fetched once instead of per editor.
      React.useEffect(() => {
        let live = true
        call({ action: 'routes' })
          .then(value => { if (live) setRoutes(value.providers) })
          .catch(() => { if (live) setRoutes([]) })
        call({ action: 'config' })
          .then(value => { if (live) setSettings(value) })
          .catch(() => { if (live) setSettings(null) })
        return () => { live = false }
      }, [call])
      const saveSettings = async () => {
        if (settings === null) return
        const value = await run({
          action: 'save-config',
          config: {
            parallelLimit: settings.parallelLimit,
          },
        })
        if (value) setSettings(value)
      }

      const activate = async (id) => {
        // `announce` makes the Host leave a boundary row in this conversation: the earlier
        // discussion stays in the log, and that row is what tells the chair to drop it.
        const value = await run({ action: 'activate', id, announce: true })
        if (value) {
          await loadScenes()
          if (openScene !== null) await loadRoles(openScene)
        }
      }

      // Scenario administration. These four plus the two role handlers below live here
      // rather than in the views so every view's button runs the same request.
      const saveScene = async () => {
        if (sceneDraft === null) return
        const value = await run({
          action: 'save-scenario',
          scenarioMeta: {
            id: sceneDraft.id,
            name: sceneDraft.name,
          },
        })
        if (value) {
          setSceneDraft(null)
          await loadScenes()
          // The scenario view reads its title from the roles payload, so refresh it too.
          if (openScene !== null && openScene === sceneDraft.id) await loadRoles(openScene)
        }
      }

      const copyScenario = async () => {
        if (copyDraft === null) return
        const value = await run({
          action: 'copy-scenario',
          id: copyDraft.id,
          newName: copyDraft.name,
        })
        if (value) {
          setCopyDraft(null)
          await loadScenes()
        }
      }

      const removeScene = async (id) => {
        const value = await run({ action: 'delete-scenario', id })
        if (value) {
          if (openScene === id) setOpenScene(null)
          await loadScenes()
        }
      }

      const saveFlow = async () => {
        if (flowDraft === null) return
        const known = (scenes || []).find(scene => scene.id === openScene)
        const value = await run({
          action: 'save-scenario',
          scenarioMeta: {
            id: openScene,
            name: known === undefined ? openScene : known.name,
            description: known === undefined ? '' : known.description,
            flow: { pattern: flowDraft.pattern, advance: flowDraft.advance },
          },
        })
        if (value) {
          setFlowDraft(null)
          await loadRoles(openScene)
          await loadScenes()
        }
      }

      // The chair has no model of its own: it runs on the conversation's model, so only the
      // scenario's extra demands are saved here.
      const saveChair = async () => {
        if (chairDraft === null) return
        const known = (scenes || []).find(scene => scene.id === openScene)
        const value = await run({
          action: 'save-scenario',
          scenarioMeta: {
            id: openScene,
            name: known === undefined ? openScene : known.name,
            description: known === undefined ? '' : known.description,
            chairInstructions: chairDraft.chairInstructions,
          },
        })
        if (value) {
          setChairDraft(null)
          await loadRoles(openScene)
          await loadScenes()
        }
      }

      const openEditor = async (id) => {
        if (id === undefined) {
          setDraft({ ...EMPTY_DRAFT })
          return
        }
        const value = await run({ action: 'read', id, scenario: openScene })
        if (value) setDraft(value)
      }

      const saveRole = async () => {
        if (draft === null) return
        const value = await run({ action: 'save', role: draft, scenario: openScene })
        if (value) {
          setDraft(null)
          await loadRoles(openScene)
          await loadScenes()
        }
      }

      const moveRole = async (id, delta) => {
        const ids = roles.map(role => role.id)
        const from = ids.indexOf(id)
        const to = from + delta
        if (from < 0 || to < 0 || to >= ids.length) return
        const next = [...ids]
        next.splice(from, 1)
        next.splice(to, 0, id)
        const value = await run({ action: 'reorder', ids: next, scenario: openScene })
        if (value) await loadRoles(openScene)
      }

      const toggleRole = async (id, enabled) => {
        const value = await run({ action: 'set-enabled', id, enabled, scenario: openScene })
        if (value) await loadRoles(openScene)
      }

      const removeRole = async (id) => {
        const value = await run({ action: 'delete', id, scenario: openScene })
        if (value) {
          await loadRoles(openScene)
          await loadScenes()
        }
      }

      const errorBanner = error
        ? h('div', {
          style: {
            border: `1px solid ${T.error}`,
            borderRadius: radius.sm,
            padding: '8px 10px',
            color: T.error,
            fontSize: '12px',
            lineHeight: 1.5,
            whiteSpace: 'pre-wrap',
          },
        }, error)
        : null

      const shell = (header, body, overlay) => h('div', {
        style: {
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          boxSizing: 'border-box',
          background: T.bgBase,
          color: T.label1,
          fontSize: '13px',
        },
      },
      h('div', {
        style: {
          position: 'sticky',
          top: 0,
          zIndex: 1,
          padding: '12px 14px 10px',
          background: T.bgBase,
          borderBottom: `1px solid ${T.border1}`,
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
        },
      }, header),
      h('div', {
        style: {
          padding: '12px 14px 18px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          overflowY: 'auto',
          flex: '1 1 auto',
        },
      }, errorBanner, body),
      // The dialog sits above the panel rather than inside its scrolling body.
      overlay || null)

      // ---- level 1: scenario list
      if (openScene === null) {
        const rows = scenes === null ? [] : scenes
        return shell(
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
            h('span', { style: { fontSize: '14px', fontWeight: 600 } }, '会饮场景'),
            h(Chip, null, `${rows.length} 个`),
            h('span', { style: { flex: '1 1 auto' } }),
            h(Button, { disabled: busy || settings === null, onClick: () => {
              setShowSettings(!showSettings)
            } }, showSettings ? '收起全局配置' : '全局配置'),
            h(Button, { disabled: busy, onClick: () => void loadScenes() }, '刷新'),
            h(Button, {
              tone: 'primary',
              disabled: busy || sceneDraft !== null,
              onClick: () => setSceneDraft({ id: '', name: '', existing: false }),
            }, '新建场景')),
          [
            showSettings && settings !== null
              ? h(GlobalSettings, {
                key: 'settings',
                config: settings,
                busy,
                onChange: setSettings,
                onSave: () => void saveSettings(),
              })
              : null,
            sceneDraft !== null
              ? h(ScenarioEditor, {
                key: 'scene-editor',
                draft: sceneDraft,
                busy,
                onChange: setSceneDraft,
                onSave: () => void saveScene(),
                onCancel: () => setSceneDraft(null),
              })
              : null,
            scenes === null
              ? h('div', { key: 'loading', style: { fontSize: '12px', color: T.label2 } }, '正在读取…')
              : rows.length === 0
                ? h('div', {
                  key: 'empty',
                  style: {
                    border: `1px dashed ${T.border2}`,
                    borderRadius: radius.md,
                    padding: '24px 16px',
                    textAlign: 'center',
                    color: T.label2,
                    lineHeight: 1.7,
                  },
                },
                h('div', { style: { fontSize: '13px', color: T.label1 } }, '还没有场景'),
                h('div', { style: { fontSize: '12px' } }, '一个场景 = 一组角色 + 会长要求，可跨项目复用'))
                : null,
            ...rows.map(scene => h(ScenarioCard, {
              key: scene.id,
              scene,
              active: scene.id === active,
              busy,
              onOpen: setOpenScene,
              onActivate: (id) => void activate(id),
              onDelete: (scene) => setPendingDelete(scene),
              onCopy: (scene) => setCopyDraft({ id: scene.id, name: `${scene.name} 副本` }),
            })),
          ],
          [
            pendingDelete === null
              ? null
              : h(ConfirmDialog, {
                key: 'confirm-delete',
                title: `删除场景「${pendingDelete.name}」？`,
                message: `会一并删除它的 ${pendingDelete.roleCount} 个角色卡和会长要求，无法撤回。`,
                confirmLabel: '删除场景',
                busy,
                onCancel: () => setPendingDelete(null),
                onConfirm: async () => {
                  const target = pendingDelete
                  setPendingDelete(null)
                  await removeScene(target.id)
                },
              }),
            sceneDraft === null
              ? null
              : h(Modal, {
                key: 'scene-modal',
                title: sceneDraft.existing ? `编辑场景 ${sceneDraft.name || sceneDraft.id}` : '新建场景',
                busy,
                onSave: () => void saveScene(),
                onCancel: () => setSceneDraft(null),
              }, h(ScenarioEditor, {
                draft: sceneDraft,
                busy,
                onChange: setSceneDraft,
              })),
            h(CopyScenarioDialog, {
              key: 'copy-modal',
              draft: copyDraft,
              busy,
              onChange: setCopyDraft,
              onSave: () => void copyScenario(),
              onCancel: () => setCopyDraft(null),
            }),
          ])
      }

      // ---- level 2: one scenario's seats (the chair, then the roles)
      const roles = list === null ? [] : list.roles
      const sceneName = list === null ? openScene : list.scenarioName
      const chairInstructions = list === null ? '' : list.chairInstructions

      const closeScene = () => { setOpenScene(null); setDraft(null); setChairDraft(null); setFlowDraft(null); setList(null) }

      return shell(
        [
          h('div', { key: 'hdr', style: { display: 'flex', alignItems: 'center', gap: '8px' } },
            h(Button, { disabled: busy, onClick: closeScene }, '← 返回场景列表'),
            h('span', { style: { fontSize: '14px', fontWeight: 600 } }, sceneName),
            h(Chip, null, `${roles.length + 1} 个席位`),
            // A conditional child, NOT `h(cond ? element : null)`: calling createElement
            // with `null` as the element type throws React error #130 as soon as the opened
            // scenario is not the active one.
            openScene === active ? h(Chip, { tone: T.brand }, '当前场景') : null,
            h('span', { style: { flex: '1 1 auto' } }),
            h(Button, {
              disabled: busy || sceneDraft !== null,
              onClick: () => {
                const known = (scenes || []).find(scene => scene.id === openScene)
                setSceneDraft({
                  id: openScene,
                  name: known === undefined ? openScene : known.name,
                  existing: true,
                })
              },
            }, '编辑'),

            h(Button, { disabled: busy, onClick: () => void loadRoles(openScene) }, '刷新')),
          // Only the non-active case needs a line: the active one already carries the chip.
          openScene === active
            ? null
            : h('div', { key: 'sub', style: { fontSize: '11px', color: T.label2 } },
              '点上一层「设为当前」可设为默认'),
        ],
        [
          // While the scenario is still loading, show a status line instead of an empty
          // chair card: the card would otherwise claim「无额外要求」before anything was read.
          list === null
            ? h('div', { key: 'loading', style: { fontSize: '12px', color: T.label2 } }, '正在读取场景…')
            : null,
          // The scenario has exactly two things to configure, so the body says so: the
          // meeting's shape first, its people second. Each group carries its own heading.
          h(Group, { key: 'g-flow', title: '流程' },
            list === null
              ? null
              : h(FlowCard, {
                key: 'flow-card',
                flow: (list && list.flow) || { pattern: 'blind-then-open', advance: 'chair' },
                busy,
                onEdit: () => setFlowDraft({
                  pattern: (list && list.flow && list.flow.pattern) || 'blind-then-open',
                  advance: (list && list.flow && list.flow.advance) || 'chair',
                }),
              })),

          h(Group, {
            key: 'g-roles',
            title: '角色',
            action: h(Button, {
              tone: 'primary',
              disabled: busy || draft !== null || chairDraft !== null || flowDraft !== null,
              onClick: () => void openEditor(undefined),
            }, '新建角色'),
          },
          // The chair is one of the seats, so it leads the roles instead of sitting in the
          // flow group: flow describes how the meeting runs, this describes who is in it.
          list === null
            ? null
            : h(ChairCard, {
              key: 'chair-card',
              sessionModel,
              busy,
              onEdit: () => setChairDraft({ chairInstructions }),
            }),



          draft === null && list !== null && roles.length === 0
            ? h('div', {
              key: 'empty-roles',
              style: {
                border: `1px dashed ${T.border2}`,
                borderRadius: radius.md,
                padding: '24px 16px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                alignItems: 'center',
                color: T.label2,
              },
            },
            h('div', { style: { fontSize: '13px', color: T.label1 } }, '还没有角色'),
            h('div', { style: { fontSize: '12px' } }, '点「新建角色」，或在对话里让我拟'))
            : null,

          draft === null
            ? roles.map((role, index) => h(RoleCard, {
              key: role.id,
              role,
              busy,
              isFirst: index === 0,
              isLast: index === roles.length - 1,
              onEdit: (id) => void openEditor(id),
              onDelete: (id) => void removeRole(id),
              onMove: (id, delta) => void moveRole(id, delta),
              onToggle: (id, enabled) => void toggleRole(id, enabled),
            }))
            : null),
        ],
        [
          sceneDraft === null
            ? null
            : h(Modal, {
              key: 'scene-modal',
              title: sceneDraft.existing ? `编辑场景 ${sceneDraft.name || sceneDraft.id}` : '新建场景',
              busy,
              onSave: () => void saveScene(),
              onCancel: () => setSceneDraft(null),
            }, h(ScenarioEditor, {
              draft: sceneDraft,
              busy,
              onChange: setSceneDraft,
            })),
          flowDraft === null
            ? null
            : h(Modal, {
              key: 'flow-modal',
              title: '编辑流程',
              busy,
              onSave: () => void saveFlow(),
              onCancel: () => setFlowDraft(null),
            }, h(FlowEditor, { draft: flowDraft, busy, onChange: setFlowDraft })),
          chairDraft === null
            ? null
            : h(Modal, {
              key: 'chair-modal',
              title: '编辑会长',
              busy,
              onSave: () => void saveChair(),
              onCancel: () => setChairDraft(null),
            }, h(ChairEditor, { draft: chairDraft, sessionModel, busy, onChange: setChairDraft })),
          h(CopyScenarioDialog, {
            key: 'copy-modal',
            draft: copyDraft,
            busy,
            onChange: setCopyDraft,
            onSave: () => void copyScenario(),
            onCancel: () => setCopyDraft(null),
          }),
          draft === null
            ? null
            : h(Modal, {
              key: 'role-modal',
              title: draft.source ? `编辑 ${draft.name || draft.id}` : '新建角色',
              busy,
              onSave: () => void saveRole(),
              onCancel: () => setDraft(null),
            }, h(RoleEditor, { draft, routes, busy, onChange: setDraft })),
        ])
    }


    /**
     * Build the one command caller both client surfaces share.
     * @param {object} ctx - client plugin context.
     * @param {string} sessionId - the session the command runs against.
     * @returns {{call: (payload: object) => Promise<object|null>}} the caller.
     */
    function makeCaller(ctx, sessionId, configListeners) {
      return {
        subscribe(listener) {
          configListeners.add(listener)
          return () => configListeners.delete(listener)
        },
        /**
         * Run one panel operation through the Host command.
         * @param {object} payload - action plus its fields.
         * @returns {Promise<object|null>} the parsed result.
         */
        async call(payload) {
          const line = `/symposium-roles ${JSON.stringify(payload)}`
          const response = await ctx.remote.commands.execute(sessionId, line, [])
          if (!response || response.ok !== true) {
            throw new Error(response && response.error ? response.error.message : '命令调用失败')
          }
          const settled = response.value
          if (settled === undefined) throw new Error('命令未被识别')
          const result = settled.result || {}
          if (result.kind === 'error') throw new Error(result.text || '命令执行失败')
          const value = result.text ? JSON.parse(result.text) : null
          if (['activate', 'save-scenario', 'delete-scenario', 'save', 'delete', 'set-enabled'].includes(payload.action)) {
            for (const listener of configListeners) listener()
          }
          return value
        },
      }
    }

    /**
     * Register the panel tab. Its entry point is the mode-gated composer dock.
     * @param {object} ctx - client plugin context.
     */
    function registerRolePanel(ctx, configListeners) {
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: TAB_ID,
        kind: TAB_KIND,
        title: () => '会饮角色',
        keepMounted: true,
      }))

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: TAB_ID,
        inject: sessionId => ({ symposium: makeCaller(ctx, sessionId, configListeners) }),
      }, ScopedRolePanel)))
    }

    function ScopedRolePanel(props) {
      const preset = readPreset(props)
      if (preset === undefined) return null
      if (preset !== PRESET_ID) return h(CloseLegacyRoleTab, props)
      return h(PanelBoundary, { key: props.sessionId }, h(RolesPanel, props))
    }

    function CloseLegacyRoleTab(props) {
      const tab = props.useTabInfo?.().tab
      const close = tab?.actions.close
      // Old Standard sessions may still restore a tab opened by the former global guide.
      React.useEffect(() => { close?.() }, [close])
      return null
    }

    /**
     * Turns a rendering failure into visible text.
     *
     * A slot whose entry throws renders nothing at all, so an exception here looks exactly
     * like an empty panel and there is no way for the user to even report what happened.
     * This boundary stays out of the way until something throws, then shows the message.
     */
    const PanelBoundary = React.Component === undefined
      ? function Passthrough(props) { return props.children }
      : class PanelBoundary extends React.Component {
        constructor(props) {
          super(props)
          this.state = { failure: null }
        }

        static getDerivedStateFromError(failure) {
          return { failure }
        }

        componentDidCatch(failure) {
          try {
            console.error('[symposium] panel render failed', failure)
          } catch {
            // Console access is not guaranteed; the visible text is the real channel.
          }
        }

        render() {
          if (this.state.failure) {
            const message = this.state.failure && this.state.failure.message
              ? this.state.failure.message
              : String(this.state.failure)
            return h('div', {
              style: {
                padding: '14px',
                fontSize: '12px',
                lineHeight: 1.7,
                color: T.error,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              },
            }, `会饮面板渲染失败：${message}`)
          }
          return this.props.children
        }
      }

    /**
     * Register the transcript renderer, the convening hint, and the role panel.
     * @param {object} ctx - client plugin context.
     */
    function apply(ctx) {
      const configListeners = new Set()
      // The panel already presents the result. Suppress the folded command row
      // in Chat, including replays of past configuration calls.
      ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
        name: 'conversation.chat.commandview',
        key: TAB_KIND,
      }, () => null))

      ctx.effect(() => ctx.uiConversation.events.register({
        kind: PROGRESS_KIND,
        target: 'chat',
        match(event) {
          const progress = progressMessage(event)
          if (!progress?.id) return null
          return { id: progress.id, role: 'start', exclusive: event.type === 'user/message' }
        },
        start: (_context, match) => ({ seq: match.event.seq, data: progressMessage(match.event) }),
        update(context, match) {
          // A captured progress sample is replayed again when admitted as user context.
          // Keep the already-closed progress row hidden during that handoff.
          if (context.state.data.done) return context.state
          return { ...context.state, data: progressMessage(match.event) }
        },
        buildViewNode(context) {
          const state = context.state
          if (!state?.data) return null
          return {
            key: context.key, id: context.id, kind: PROGRESS_KIND, target: 'chat',
            anchorSeq: state.seq, location: context.start?.location ?? { kind: 'unresolved' },
            visibility: state.data.done ? 'hidden' : 'visible', data: state.data,
          }
        },
      }))

      ctx.uiConversation.events.register({
        kind: KIND,
        target: 'chat',
        match(event) {
          if (event.type !== 'user/message') return null
          const source = event.data && event.data.source
          if (!source) return null
          if (source.kind !== SPEECH && source.kind !== CHAIR && source.kind !== ROUND) return null
          return { id: `symposium:${String(event.data.id)}`, role: 'start', exclusive: true }
        },
        start(_context, match) {
          const message = match.event.data
          const source = message.source || {}
          return {
            seq: match.event.seq,
            text: textOf(message.content),
            roleId: source.roleId || '',
            roleName: source.roleName || source.roleId || '',
            roleTitle: source.roleTitle || '',
            round: typeof source.round === 'number' ? source.round : undefined,
            provider: source.provider || '',
            model: source.model || '',
            absent: source.absent === true,
            color: typeof source.color === 'string' && /^#[0-9a-f]{6}$/i.test(source.color) ? source.color : '',
            isRound: source.kind === ROUND,
            roundPhase: source.roundPhase === 'start' ? 'start' : 'end',
          }
        },
        update: context => context.state,
        buildViewNode(context) {
          if (context.state === undefined) return null
          // Chat requires these engine-owned fields on every node it dispatches; omitting
          // them makes the row fail to place in the timeline.
          return {
            key: context.key,
            kind: KIND,
            id: context.id,
            target: 'chat',
            anchorSeq: context.state.seq,
            location: context.start ? context.start.location : { kind: 'unresolved' },
            visibility: 'visible',
            data: context.state,
          }
        },
      })

      ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
        name: 'conversation.chat.node',
        key: KIND,
      }, SpeechRow))

      ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
        name: 'conversation.chat.node', key: PROGRESS_KIND,
      }, inSymposium(RoundProgress)))

      ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
        name: 'conversation.chat.turnTail', id: 'symposium-chair-style', order: 90,
      }, inSymposium(ChairCardStyle)))

      ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
        name: 'conversation.composer.dock',
        id: 'symposium-setup',
        order: 40,
        inject: sessionId => ({
          symposium: makeCaller(ctx, sessionId, configListeners),
          openRoles: () => ctx.sidebarRight.openTab(TAB_KIND),
        }),
      }, inSymposium(SessionHint)))

      registerRolePanel(ctx, configListeners)
    }

    return {
      // `remote.commands` is a sub-path service of `remote`: declaring only the parent
      // leaves this call unresolved.
      inject: ['slots', 'uiConversation', 'sidebarRight', 'sidebarRightTabs', 'remote', 'remote.commands'],
      apply,
    }
  },
})
