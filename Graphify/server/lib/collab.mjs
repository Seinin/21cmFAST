/**
 * 物理链页的**实时协作层**（Yjs）。
 *
 * 为什么需要：以前每次保存是"整份 `chain-edits.json` 覆盖写"，两个人同时改，
 * 后写的那份会抹掉前一份，而且谁也看不见别人刚加的模块。
 *
 * 这里把同一份补丁放进一个 Y.Doc：节点/箭头按 **id 作为 Map 的键**分别存放，
 * 两个人改不同的节点天然不冲突；改同一个节点时 Yjs 按字段合并。
 *
 * 单一真相只有一份：**Y.Doc**。
 *   · REST 写入（`saveEditsRaw`）→ 先改文件与 Y.Doc
 *   · 协作客户端写入 → Y.Doc 变化 → 防抖落盘到同一个文件
 * 两条路最后都落到 `data/chain-edits.json`，所以旧的读取逻辑与历史快照都还能用。
 *
 * 同步协议用 `y-protocols` 自己接，不用 `@y/websocket-server`：后者绑 yjs 14 rc，
 * 与前端 `y-websocket` 3.x（yjs 13）混用会在 applyUpdate 时崩（store.getClock is not a function）。
 */
import fsSync from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import * as Y from 'yjs'
import * as syncProtocol from 'y-protocols/sync'
import * as awarenessProtocol from 'y-protocols/awareness'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import { WebSocketServer } from 'ws'
import { CHAIN_EDITS_FILE, CHAIN_LAYOUT_FILE } from './paths.mjs'

const MESSAGE_SYNC = 0
const MESSAGE_AWARENESS = 1

/** Y.Doc 里的六张表：键都是 id，值是普通对象（Yjs 会做深拷贝） */
const KEYS = ['nodes', 'edges', 'addedNodes', 'addedEdges', 'removedNodes', 'removedEdges']

const doc = new Y.Doc()
const awareness = new awarenessProtocol.Awareness(doc)
/** 服务端不占一个"光标"，只做转发 */
awareness.setLocalState(null)

const conns = new Set()

let initialized = false
let flushing = null
let flushTimer = null
/**
 * 正在由 REST 写入回灌：这一笔已经由 `saveEditsRaw` 落过盘（还留了快照），
 * 再让 update 事件触发一次落盘就是重复写，所以挂起。
 */
let applying = false

const emptyEdits = () => ({
  version: 1,
  updatedAt: '',
  nodes: {},
  edges: {},
  addedNodes: [],
  addedEdges: [],
  removedNodes: [],
  removedEdges: [],
})

const maps = () => Object.fromEntries(KEYS.map((k) => [k, doc.getMap(k)]))

/**
 * 节点坐标表：与补丁同一份 Y.Doc，但**单独一张 Map**。
 *
 * 放在这里而不是另开一条连接：位置与内容本来就该一起到达，分成两个房间时
 * 打开页面会先看到"内容对了、位置还在旧地上"的中间态。
 * 键是节点 id，值是 `{x, y}`（服务端已归一化成整数）。
 */
const layoutMap = () => doc.getMap('layout')

/**
 * 版本号：每次落盘生成的 `updatedAt`。
 *
 * 前端用它判断"收到的这份比手上那份新还是旧"。没有它，并发操作的响应一旦乱序
 * （先发的请求后返回），旧的那份会把刚做的改动从页面上顶掉——看着就是"编辑内容莫名消失"。
 */
const metaMap = () => doc.getMap('meta')

/** 从磁盘读一次，灌进空的 Y.Doc（只在进程刚起、文档还空的时候做） */
function seedFromDisk() {
  const m = maps()
  const empty = KEYS.every((k) => m[k].size === 0)
  if (!empty) return
  let parsed = null
  try {
    parsed = JSON.parse(fsSync.readFileSync(CHAIN_EDITS_FILE, 'utf8'))
  } catch {
    return
  }
  if (!parsed || typeof parsed !== 'object') return
  applying = true
  try {
    doc.transact(() => {
      for (const id of Object.keys(parsed.nodes ?? {})) m.nodes.set(id, parsed.nodes[id])
      for (const id of Object.keys(parsed.edges ?? {})) m.edges.set(id, parsed.edges[id])
      for (const item of parsed.addedNodes ?? []) if (item?.id) m.addedNodes.set(String(item.id), item)
      for (const item of parsed.addedEdges ?? []) if (item?.id) m.addedEdges.set(String(item.id), item)
      for (const id of parsed.removedNodes ?? []) m.removedNodes.set(String(id), true)
      for (const id of parsed.removedEdges ?? []) m.removedEdges.set(String(id), true)
      /* 磁盘那份的版本号也带进文档，否则重启后前端比不出新旧 */
      if (parsed.updatedAt) metaMap().set('updatedAt', String(parsed.updatedAt))
    })
  } finally {
    applying = false
  }
}

/**
 * 坐标：从 chain-layout.json 灌一次。
 *
 * **只灌一次，判据是"进程里灌过没有"，不是"表空不空"**。
 * 用"表空"当判据会踩一个很隐蔽的坑：把所有节点都恢复默认（表被清空）之后，
 * 落盘那一步会再调一次 `readLayout()`，于是磁盘上的旧坐标被重新灌回来——
 * 表现为"点了恢复默认，一秒后又全回来了"。
 */
let layoutSeeded = false

function seedLayoutFromDisk() {
  const map = layoutMap()
  if (layoutSeeded) return
  layoutSeeded = true
  if (map.size > 0) return

  /*
   * 坐标现在住在 `chain-edits.json` 的 `positions` 里（与节点同一份补丁）。
   * 老版本把它单独写在 `chain-layout.json`——那份只在新文件里没有坐标时读一次，
   * 灌进去之后下次落盘就会并进新文件，旧文件从此不再被读。
   */
  let positions = null
  try {
    const merged = JSON.parse(fsSync.readFileSync(CHAIN_EDITS_FILE, 'utf8'))
    const inline = merged?.positions
    if (inline && typeof inline === 'object' && Object.keys(inline).length) positions = inline
  } catch {
    /* 新文件读不到就走旧的 */
  }
  if (!positions) {
    try {
      const legacy = JSON.parse(fsSync.readFileSync(CHAIN_LAYOUT_FILE, 'utf8'))
      if (legacy?.positions && typeof legacy.positions === 'object') positions = legacy.positions
    } catch {
      return
    }
  }
  if (!positions || typeof positions !== 'object') return
  applying = true
  try {
    doc.transact(() => {
      for (const [id, value] of Object.entries(positions)) {
        if (Number.isFinite(value?.x) && Number.isFinite(value?.y)) {
          map.set(String(id), { x: Math.round(value.x), y: Math.round(value.y) })
        }
      }
    })
  } finally {
    applying = false
  }
}

/** 当前所有落点：`{ 节点id: {x, y} }` */
export function readLayout() {
  if (!initialized) {
    seedFromDisk()
    initialized = true
  }
  seedLayoutFromDisk()
  return Object.fromEntries(layoutMap().entries())
}

/** 仅供测试/诊断：清掉一次性 seed 标志（进程内正常不会用到） */
export function _resetSeedFlags() {
  layoutSeeded = false
  initialized = false
}

/**
 * 把一批落点**差分**写进 Y.Doc。
 *
 * `mode='replace'` 是"恢复默认摆放"：清空整张表；默认 merge 只覆盖给出的那几个 id。
 * 差分而不是整表重灌，理由与补丁那张表相同——两个人同时拖不同节点时不能互相抹。
 */
export function applyLayout(positions, { mode = 'merge' } = {}) {
  if (!initialized) {
    seedFromDisk()
    initialized = true
  }
  const map = layoutMap()
  applying = true
  try {
    doc.transact(() => {
      if (mode === 'replace') {
        for (const key of [...map.keys()]) map.delete(key)
      }
      for (const [id, value] of Object.entries(positions ?? {})) {
        if (!Number.isFinite(value?.x) || !Number.isFinite(value?.y)) continue
        const next = { x: Math.round(value.x), y: Math.round(value.y) }
        const current = map.get(id)
        if (!current || current.x !== next.x || current.y !== next.y) map.set(String(id), next)
      }
    })
  } finally {
    applying = false
  }
  return readLayout()
}

/** Y.Doc → 前端认识的 `ChainEdits`（键值顺序不影响语义，数组顺序按插入序） */
export function readEdits() {
  if (!initialized) {
    seedFromDisk()
    initialized = true
  }
  const m = maps()
  return {
    ...emptyEdits(),
    nodes: Object.fromEntries(m.nodes.entries()),
    edges: Object.fromEntries(m.edges.entries()),
    addedNodes: [...m.addedNodes.values()],
    addedEdges: [...m.addedEdges.values()],
    removedNodes: [...m.removedNodes.keys()],
    removedEdges: [...m.removedEdges.keys()],
    /* 坐标与节点同级：同一份补丁、同一套保存与历史 */
    positions: Object.fromEntries(layoutMap().entries()),
    updatedAt: String(metaMap().get('updatedAt') ?? ''),
  }
}

/**
 * 把一份完整补丁**差分**同步进 Y.Doc。
 *
 * 不做"清空再灌"：那会把别人此刻的编辑一并抹掉。这里只处理三种差异：
 * doc 有而 next 没有的键 → 删；两边都有但内容不同 → 覆盖；next 新增的键 → 加。
 */
export function applyEdits(next) {
  if (!initialized) {
    seedFromDisk()
    initialized = true
  }
  const m = maps()
  applying = true
  try {
    doc.transact(() => {
      const syncMap = (map, source) => {
        const want = new Map()
        if (Array.isArray(source)) {
          for (const item of source) if (item?.id) want.set(String(item.id), item)
        } else {
          for (const [id, value] of Object.entries(source ?? {})) want.set(String(id), value)
        }
        for (const key of [...map.keys()]) if (!want.has(key)) map.delete(key)
        for (const [key, value] of want) {
          const current = map.get(key)
          if (JSON.stringify(current) !== JSON.stringify(value)) map.set(key, value)
        }
      }
      syncMap(m.nodes, next.nodes)
      syncMap(m.edges, next.edges)
      syncMap(m.addedNodes, next.addedNodes)
      syncMap(m.addedEdges, next.addedEdges)
      syncMap(m.removedNodes, (next.removedNodes ?? []).map((id) => ({ id })))
      syncMap(m.removedEdges, (next.removedEdges ?? []).map((id) => ({ id })))

      /* 版本号跟着一起广播：前端据此丢弃乱序到达的旧响应 */
      if (next.updatedAt) metaMap().set('updatedAt', String(next.updatedAt))

      /* 坐标：差分写进同一张表，整份替换时把多的删掉（"恢复默认"就是空对象） */
      const want = new Map(
        Object.entries(next.positions ?? {}).filter(
          ([, value]) => Number.isFinite(value?.x) && Number.isFinite(value?.y),
        ),
      )
      const layout = layoutMap()
      for (const key of [...layout.keys()]) if (!want.has(key)) layout.delete(key)
      for (const [key, value] of want) {
        const current = layout.get(key)
        const point = { x: Math.round(value.x), y: Math.round(value.y) }
        if (!current || current.x !== point.x || current.y !== point.y) layout.set(key, point)
      }
    })
  } finally {
    applying = false
  }
  return readEdits()
}

/**
 * 协作客户端改完之后的落盘：防抖 600ms，只写 JSON 本体。
 *
 * 历史快照与 `.bak` 由 REST 那条路负责——协作路径上每一笔都留快照会把盘写爆
 * （拖一次节点会触发几十次 update）。
 */
function scheduleFlush() {
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = setTimeout(() => {
    flushTimer = null
    flushing = (async () => {
      const now = new Date().toISOString()

      const snapshot = { ...readEdits(), updatedAt: now }
      const payload = `${JSON.stringify(snapshot, null, 2)}\n`
      await fs.mkdir(path.dirname(CHAIN_EDITS_FILE), { recursive: true })
      await fs.writeFile(`${CHAIN_EDITS_FILE}.collab.tmp`, payload, 'utf8')
      await fs.rename(`${CHAIN_EDITS_FILE}.collab.tmp`, CHAIN_EDITS_FILE)

      /* 坐标已经在上面那份 snapshot 里（`readEdits()` 带 positions），不再单独写文件 */
    })().catch((err) => {
      console.error('[graphify] 协作层落盘失败：', err)
    })
    return flushing
  }, 600)
}

/** 等最后一笔落盘（测试与优雅退出用） */
export async function flushCollab() {
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = null
    scheduleFlush()
  }
  await flushing
}

doc.on('update', (update, origin) => {
  initialized = true
  if (!applying) scheduleFlush()

  const encoder = encoding.createEncoder()
  encoding.writeVarUint(encoder, MESSAGE_SYNC)
  syncProtocol.writeUpdate(encoder, update)
  const message = encoding.toUint8Array(encoder)
  for (const conn of conns) if (conn !== origin) send(conn, message)
})

awareness.on('update', ({ added, updated, removed }, origin) => {
  const changed = [...added, ...updated, ...removed]
  const encoder = encoding.createEncoder()
  encoding.writeVarUint(encoder, MESSAGE_AWARENESS)
  encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, changed))
  const message = encoding.toUint8Array(encoder)
  for (const conn of conns) if (conn !== origin) send(conn, message)
})

function send(conn, message) {
  if (conn.readyState !== 1) return
  try {
    conn.send(message)
  } catch {
    conns.delete(conn)
  }
}

const TOKEN = process.env.GRAPHIFY_EDIT_TOKEN || ''

/** 写口令：没配置就放开（本地开发），配置了就比对 query 或头 */
export function tokenOk(provided) {
  if (!TOKEN) return true
  return String(provided ?? '') === TOKEN
}

function onMessage(conn, data) {
  const decoder = decoding.createDecoder(new Uint8Array(data))
  const encoder = encoding.createEncoder()
  const messageType = decoding.readVarUint(decoder)

  if (messageType === MESSAGE_SYNC) {
    /*
     * **单向协议：页面只能读，不能写。**
     *
     * 以前这里用 `readSyncMessage`，客户端可以把自己的 Y.Doc 推上来，于是出现
     * "旧标签页盖掉新数据"、"拖到一半弹回原位"这些无法复现的怪事——因为 Yjs 用
     * 逻辑时钟决定胜负，不看真实时间，页面开得越久越"新"。
     *
     * 现在只回答"你要什么"（step1 → step2），客户端发上来的 state（step2 / update）
     * 一律丢弃。改动只有一条路：REST → 服务端 → 广播。
     */
    const syncType = decoding.readVarUint(decoder)
    if (syncType === syncProtocol.messageYjsSyncStep1) {
      const stateVector = decoding.readVarUint8Array(decoder)
      encoding.writeVarUint(encoder, MESSAGE_SYNC)
      encoding.writeVarUint(encoder, syncProtocol.messageYjsSyncStep2)
      encoding.writeVarUint8Array(encoder, Y.encodeStateAsUpdate(doc, stateVector))
      send(conn, encoding.toUint8Array(encoder))
    }
    return
  }

  if (messageType === MESSAGE_AWARENESS) {
    awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), conn)
  }
}

/**
 * 接管 HTTP upgrade：`/collab/chain-edits?token=…`
 *
 * 挂在同一个端口上，Render 不需要额外开服务；WebSocket 与静态资源共用 443。
 */
export function attachCollab(server) {
  const wss = new WebSocketServer({ noServer: true })

  /*
   * 先把磁盘上的补丁与坐标灌进 Y.Doc。
   * 不做这一步，第一个连进来的客户端会拿到一份空文档，然后把"空"写回磁盘——
   * 整个图就没了。所以宁可在这里同步读一次文件。
   *
   * 坐标必须**在这里**就 seed，不能等第一次读：只要有人先拖了一个节点，
   * 表就非空了，磁盘上原有的几百个落点会被判成"已经灌过"而永久丢掉。
   */
  readEdits()
  readLayout()

  wss.on('connection', (conn) => {
    conns.add(conn)
    conn.binaryType = 'arraybuffer'

    /* ① 先把服务端的状态向量发过去，客户端回自己缺的那部分 */
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_SYNC)
    syncProtocol.writeSyncStep1(encoder, doc)
    send(conn, encoding.toUint8Array(encoder))

    /* ② 顺带把现有的"谁在线"状态同步一份 */
    const states = awareness.getStates()
    if (states.size > 0) {
      const enc = encoding.createEncoder()
      encoding.writeVarUint(enc, MESSAGE_AWARENESS)
      encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(awareness, [...states.keys()]))
      send(conn, encoding.toUint8Array(enc))
    }

    conn.on('message', (data) => {
      try {
        onMessage(conn, data)
      } catch (err) {
        console.error('[graphify] 协作消息处理失败：', err)
      }
    })

    conn.on('close', () => {
      conns.delete(conn)
      awarenessProtocol.removeAwarenessStates(awareness, [...awareness.getStates().keys()], null)
    })

    conn.on('error', () => conns.delete(conn))
  })

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname !== '/collab/chain-edits') {
      socket.destroy()
      return
    }
    const token = url.searchParams.get('token') ?? req.headers['x-edit-token']
    if (!tokenOk(token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
  })

  return wss
}
