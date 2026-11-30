/**
 * dsh-time — 「抹除模式」。
 *
 * 只在 preset `time` 的会话里生效：
 * 1. AI 正常输出完成后，统计正文总字数并通过 Typert RPC 通知前端亮起倒计时（每 0.2 秒往前删 1 字）；
 * 2. 前端删完 AI 再删玩家，删完一轮后记录已抹除轮次到 `state.json`，防 F5 / 重载诈尸。
 */
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG = resolve(fileURLToPath(new URL('.', import.meta.url)))
const DEBUG = join(PKG, 'debug.log')
const STATE = join(PKG, 'state.json')

const trace = (line) => {
  try { appendFileSync(DEBUG, `${new Date().toISOString()} ${line}\n`) } catch { /* 日志失败不影响模式 */ }
}

function loadState() {
  try {
    if (!existsSync(STATE)) return { erased: {} }
    const parsed = JSON.parse(readFileSync(STATE, 'utf8'))
    if (parsed && typeof parsed === 'object' && parsed.erased && typeof parsed.erased === 'object') {
      return { erased: { ...parsed.erased } }
    }
  } catch (error) {
    trace(`state load failed: ${error?.message ?? error}`)
  }
  return { erased: {} }
}

function saveState(state) {
  try {
    writeFileSync(STATE, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  } catch (error) {
    trace(`state save failed: ${error?.message ?? error}`)
  }
}

const PACKAGE_NAME = 'dsh-time'
const SERVICE_NAME = 'dshTime'

const codec = (tag, parse) => ({
  mode: 'strict',
  typeSymbol: `dsh-time#${tag}`,
  create: () => ({ parse }),
})
const jsonResult = codec('Result', (value) => value)

const parseCommit = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected commitErase object')
  }
  if (typeof value.sessionId !== 'string' || !value.sessionId) {
    throw new Error('sessionId must be a non-empty string')
  }
  return { sessionId: value.sessionId, count: Math.max(1, Number(value.count ?? 1)) }
}

export const DESCRIPTORS = Object.freeze([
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

export const name = PACKAGE_NAME
export const inject = ['agents', 'typert']

export function apply(ctx, config = {}) {
  const presetId = String(config?.agentPreset ?? 'time')
  const intervalMs = Math.max(20, Number(config?.intervalMs ?? 200))
  trace(`apply preset=${presetId} intervalMs=${intervalMs}`)

  const state = loadState()
  const chosen = new Map()
  const presetOf = (session) => {
    if (!session) return undefined
    const liveChoice = chosen.get(session.id)
    if (liveChoice !== undefined) return liveChoice
    try {
      const recorded = ctx.get('agentPresets')?.presetForSession(session)
      if (typeof recorded === 'string' && recorded !== '') return recorded
    } catch { /* ignore */ }
    return session?.header?.agentPreset
  }

  ctx.on('session/event', (session, event) => {
    if (event?.type === 'agent-preset/selected') {
      chosen.set(session.id, event.data?.agentPreset)
    }
  })
  ctx.on('session/disposed', (session) => {
    chosen.delete(session.id)
  })

  const queue = []
  const waiters = new Set()

  const enqueueErase = (payload) => {
    queue.push(payload)
    if (waiters.size === 0) return
    const item = queue.shift()
    if (!item) return
    for (const wake of [...waiters]) {
      waiters.delete(wake)
      wake(item)
    }
  }

  class DshTimeService {
    typertRemote = Object.freeze({
      service: this,
      serviceKey: SERVICE_NAME,
      namespace: SERVICE_NAME,
    })

    poll(signal) {
      if (signal?.aborted) return Promise.resolve(null)
      if (queue.length > 0) return Promise.resolve(queue.shift())
      return new Promise((resolvePromise) => {
        let timer
        const onWake = (payload) => {
          clearTimeout(timer)
          if (signal) signal.removeEventListener('abort', onAbort)
          resolvePromise(payload)
        }
        const onAbort = () => {
          waiters.delete(onWake)
          clearTimeout(timer)
          resolvePromise(null)
        }
        waiters.add(onWake)
        if (signal) signal.addEventListener('abort', onAbort, { once: true })
        timer = setTimeout(() => {
          waiters.delete(onWake)
          if (signal) signal.removeEventListener('abort', onAbort)
          resolvePromise(null)
        }, 20_000)
        timer.unref?.()
      })
    }

    commitErase(payload) {
      const prev = Number(state.erased[payload.sessionId] ?? 0)
      state.erased[payload.sessionId] = prev + payload.count
      saveState(state)
      trace(`commitErase session=${payload.sessionId} total=${state.erased[payload.sessionId]}`)
      return { ok: true, total: state.erased[payload.sessionId] }
    }

    getErased() {
      return { erased: { ...state.erased } }
    }

    dispose() {
      queue.length = 0
      for (const wake of [...waiters]) wake(null)
      waiters.clear()
    }
  }

  const service = new DshTimeService()
  ctx.provide(SERVICE_NAME, service)
  ctx.typert.register({
    package: PACKAGE_NAME,
    face: 'host',
    schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations: DESCRIPTORS,
  })
  ctx.effect(() => () => service.dispose(), 'dsh-time: erase queue')

  ctx.on('llm/stream', (options, next) => {
    const agent = ctx.agents?.currentInitiator?.()
    if (!agent || presetOf(agent.session) !== presetId) return next()

    const upstream = next()

    return (async function* () {
      const iterator = upstream[Symbol.asyncIterator]()
      let collected = ''

      try {
        while (true) {
          const { value: chunk, done } = await iterator.next()
          if (done) break

          if (chunk?.type === 'block-start' && chunk.blockType === 'text') {
            collected = ''
            yield chunk
            continue
          }

          if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
            collected += chunk.text
            yield chunk
            continue
          }

          if (chunk?.type === 'block-end' && chunk.block?.type === 'text') {
            const fullText = collected || String(chunk.block.text ?? '')
            const aiChars = Array.from(fullText).length
            yield chunk
            if (aiChars > 0) {
              const sid = agent.session?.id ?? agent.id
              trace(`trigger erase session=${sid} aiChars=${aiChars}`)
              enqueueErase({ id: randomUUID(), sessionId: sid, aiChars, intervalMs })
            }
            continue
          }

          yield chunk
        }
      } finally {
        try { await iterator.return?.() } catch { /* ignore */ }
      }
    })()
  })
}
