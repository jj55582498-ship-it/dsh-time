window.__ModuleLoader__.load({
  id: 'dsh-time',
  factory: () => {
    const PACKAGE_NAME = 'dsh-time'
    const SERVICE_NAME = 'dshTime'

    const codec = (tag, parse) => ({
      mode: 'strict',
      typeSymbol: `dsh-time#${tag}`,
      create: () => ({ parse }),
    })
    const jsonResult = codec('Result', (value) => value)
    const parseCommit = (value) => value

    const DESCRIPTORS = Object.freeze([
      {
        id: `${PACKAGE_NAME}#${SERVICE_NAME}/poll`,
        service: SERVICE_NAME,
        namespace: SERVICE_NAME,
        method: 'poll',
        invocation: { kind: 'direct' },
        result: jsonResult,
        parameters: [],
        cancellation: { parameter: 'signal' },
      },
      {
        id: `${PACKAGE_NAME}#${SERVICE_NAME}/commitErase`,
        service: SERVICE_NAME,
        namespace: SERVICE_NAME,
        method: 'commitErase',
        invocation: { kind: 'direct' },
        result: jsonResult,
        parameters: [
          { name: 'payload', wire: 'payload', source: 'json', codec: codec('Commit', parseCommit) },
        ],
      },
      {
        id: `${PACKAGE_NAME}#${SERVICE_NAME}/getErased`,
        service: SERVICE_NAME,
        namespace: SERVICE_NAME,
        method: 'getErased',
        invocation: { kind: 'direct' },
        result: jsonResult,
        parameters: [],
      },
    ])

    let badge = null
    let runningTimer = null

    function ensureBadge() {
      if (badge) return badge
      badge = document.createElement('div')
      badge.dataset.dshTimeBadge = 'true'
      badge.style.cssText = [
        'position:fixed', 'top:88px', 'right:20px', 'z-index:2147483645',
        'padding:8px 14px', 'border-radius:999px',
        'background:rgba(15,23,42,0.92)', 'color:#fef08a',
        'border:1px solid rgba(250,204,21,0.45)',
        'box-shadow:0 10px 28px rgba(0,0,0,0.4)',
        'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
        'font-size:12.5px', 'font-weight:600', 'pointer-events:none',
      ].join(';')
      document.body.append(badge)
      return badge
    }

    function hideBadge() {
      if (badge) {
        badge.remove()
        badge = null
      }
    }

    function findMessageBubbles(role) {
      const selectors = role === 'assistant'
        ? [
            '[data-chat-flow-kind="assistant-step"]:not([data-chat-group-part="reasoning"]):not([data-turn-process-hidden="true"])',
            '[data-chat-flow-kind="assistant-step"]',
            '[data-message-role="assistant"]',
            '.message-assistant',
          ]
        : [
            '[data-chat-flow-kind="user"]',
            '[class*="userRow"]',
            '[data-message-role="user"]',
            '.message-user',
          ]
      for (const sel of selectors) {
        const list = [...document.querySelectorAll(sel)].filter((el) => el.dataset.dshTimeErased !== '1')
        if (list.length > 0) return list
      }
      return []
    }

    function textNodesOf(root) {
      const nodes = []
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement
          if (parent && parent.closest('button, [role="button"], [class*="actions"], time')) {
            return NodeFilter.FILTER_REJECT
          }
          return node.textContent && node.textContent.length > 0
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_SKIP
        },
      })
      let n
      while ((n = walker.nextNode())) nodes.push(n)
      return nodes
    }

    function countChars(el) {
      if (!el) return 0
      return textNodesOf(el).reduce((sum, n) => sum + Array.from(n.textContent).length, 0)
    }

    function popOneCharFromEnd(el) {
      const nodes = textNodesOf(el)
      for (let i = nodes.length - 1; i >= 0; i--) {
        const chars = Array.from(nodes[i].textContent)
        if (chars.length > 0) {
          chars.pop()
          nodes[i].textContent = chars.join('')
          return true
        }
      }
      return false
    }

    function hideBubble(el, alsoHideTurn = false) {
      if (!el) return
      el.dataset.dshTimeErased = '1'
      el.style.display = 'none'
      if (alsoHideTurn) {
        const turn = el.getAttribute?.('data-chat-turn')
        if (turn) {
          for (const row of document.querySelectorAll(`[data-chat-turn="${turn}"]`)) {
            row.dataset.dshTimeErased = '1'
            row.style.display = 'none'
          }
        }
      }
    }

    function applyErasedCount(count) {
      if (!count || count <= 0) return
      const users = findMessageBubbles('user')
      const assistants = findMessageBubbles('assistant')
      for (let i = 0; i < count; i++) {
        if (users[i]) hideBubble(users[i])
        if (assistants[i]) hideBubble(assistants[i])
      }
    }

    function startEraseCycle(api, sessionId, initialAiChars, intervalMs) {
      if (runningTimer) {
        clearInterval(runningTimer)
        runningTimer = null
      }

      let phase = 'assistant'
      let targetEl = findMessageBubbles('assistant').at(-1) ?? null
      let remaining = targetEl ? countChars(targetEl) : initialAiChars

      const refreshPhase = () => {
        if (phase === 'assistant') {
          hideBubble(targetEl)
          phase = 'user'
          targetEl = findMessageBubbles('user').at(-1) ?? null
          remaining = targetEl ? countChars(targetEl) : 0
          if (remaining > 0) return true
        }
        hideBubble(targetEl, true)
        void api.commitErase({ sessionId, count: 1 }).catch(() => {})
        // 玩家对话删完 -> 回到更早一轮的 AI 对话，重新计算计时器
        phase = 'assistant'
        targetEl = findMessageBubbles('assistant').at(-1) ?? null
        remaining = targetEl ? countChars(targetEl) : 0
        return remaining > 0
      }

      const renderTimer = () => {
        const el = ensureBadge()
        const sec = ((remaining * intervalMs) / 1000).toFixed(1)
        const label = phase === 'assistant' ? '⏳ 正在抹除 AI 回复' : '🔥 正在抹除玩家发言'
        el.textContent = `${label} · ${sec}s（余 ${remaining} 字）`
      }

      if (remaining <= 0) {
        hideBadge()
        return
      }
      renderTimer()

      runningTimer = setInterval(() => {
        if (targetEl) popOneCharFromEnd(targetEl)
        remaining = Math.max(0, remaining - 1)
        if (remaining <= 0) {
          if (!refreshPhase()) {
            clearInterval(runningTimer)
            runningTimer = null
            hideBadge()
            return
          }
        }
        renderTimer()
      }, intervalMs)
    }

    return {
      name: PACKAGE_NAME,
      inject: ['remote'],
      async apply(ctx) {
        const remote = ctx.get('remote')
        if (!remote) return
        try {
          await remote.$mount({ package: PACKAGE_NAME, descriptors: DESCRIPTORS })
        } catch {
          return
        }
        const api = ctx.get(`remote.${SERVICE_NAME}`)
        if (!api) return

        const controller = new AbortController()
        let disposed = false

        const syncErasedFromHost = async () => {
          try {
            const res = await api.getErased()
            const val = res && typeof res === 'object' && 'ok' in res ? (res.ok ? res.value : null) : res
            const map = val?.erased
            if (map && typeof map === 'object') {
              const maxErased = Math.max(0, ...Object.values(map).map((n) => Number(n) || 0))
              if (maxErased > 0) applyErasedCount(maxErased)
            }
          } catch { /* ignore */ }
        }

        void syncErasedFromHost()

        ctx.effect(() => () => {
          disposed = true
          controller.abort()
          if (runningTimer) clearInterval(runningTimer)
          hideBadge()
        })

        ;(async () => {
          while (!disposed) {
            try {
              const res = await api.poll(controller.signal)
              if (res && typeof res === 'object' && 'ok' in res && !res.ok) {
                if (!disposed) await new Promise((r) => setTimeout(r, 800))
                continue
              }
              const item = res && typeof res === 'object' && 'ok' in res ? res.value : res
              if (!item || !item.sessionId) {
                if (!disposed) await new Promise((r) => setTimeout(r, 150))
                continue
              }
              startEraseCycle(api, item.sessionId, item.aiChars, item.intervalMs || 200)
            } catch {
              if (!disposed) await new Promise((r) => setTimeout(r, 800))
            }
          }
        })()
      },
    }
  },
})
