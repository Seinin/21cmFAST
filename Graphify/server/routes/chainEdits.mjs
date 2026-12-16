/**
 * 物理链页的手动修改口（`data/chain-edits.json`）。
 *
 * 只碰这一个文件：不动真源、不动生成物、不进画布的历史目录。
 * 每个动作都是「读补丁 → 改一项 → 原子写回」，所以并发两次点击不会互相抹掉。
 */
import fs from 'node:fs'
import path from 'node:path'
import { Router } from 'express'
import { pickEdgePatch, pickNewContainer, pickNewEdge, pickNewNode, pickNewSubgraph, pickNodePatch, readChainEdits, resetChainEdits, snapshotChainSave, updateChainEdits, writeChainPositions } from '../lib/chainEdits.mjs'
import { tokenOk } from '../lib/collab.mjs'
import { ROOT_DIR } from '../lib/paths.mjs'

export const chainEditsRouter = Router()

/**
 * 写入口令。
 *
 * 部署成公开站点后，"谁都能改"意味着"谁都能删"。口令只挡误操作与随手乱写：
 * 配了 `GRAPHIFY_EDIT_TOKEN` 就要求请求头带上同一个值，没配就放开（本地开发）。
 * 读接口不受限——页面打开就要能看图。
 */
chainEditsRouter.use((req, res, next) => {
  if (req.method === 'GET') return next()
  if (!tokenOk(req.headers['x-edit-token'])) {
    return res.status(401).json({ error: '写入口令不对，改动没有保存' })
  }
  return next()
})

const fail = (status, message) => Object.assign(new Error(message), { status })

/**
 * 生成物里的全部节点 id（进程内缓存一次）。
 *
 * 删除必须按这张表算子孙：`seg:1:1` 的模块（`seg:1:1:m1`…）是生成物里的**独立节点**，
 * 补丁层里根本看不见它们。只删父节点，子节点就留在图上成了孤儿——父节点没了、子节点还在，
 * 进那一页/从检索点进去又冒出来，看上去就是"删不掉"。
 */
let generatedCache = null
/** 生成物（基座）读一次就缓存：它只在 `npm run build:chain` 之后才会变 */
function readGenerated() {
  if (generatedCache) return generatedCache
  try {
    const file = path.join(ROOT_DIR, 'src', 'generated', 'physics-chain.json')
    generatedCache = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    generatedCache = {}
  }
  return generatedCache
}

/** 生成物里所有带 id 的池子（表面框与段、子图成员、根图、块、框外盒、子图模块、物理量、驱动量） */
function basePools(artifact) {
  const fields = artifact?.graph?.fields ?? {}
  return [
    ...(fields.subgraph ?? []),
    ...(fields.nodes ?? []),
    ...(artifact?.graph?.nodes ?? []),
    ...(artifact?.graph?.blocks?.items ?? []),
    ...(artifact?.graph?.containers?.items ?? []),
    ...(artifact?.graph?.subModules?.items ?? []).flatMap((group) => group.modules ?? []),
    ...(artifact?.nodes ?? []),
    ...(artifact?.drivers ?? []),
  ]
}

let generatedNodeIds = null
function baseNodeIds() {
  if (!generatedNodeIds) {
    generatedNodeIds = new Set(basePools(readGenerated()).map((item) => String(item?.id ?? '')).filter(Boolean))
  }
  return generatedNodeIds
}

/**
 * 删一个节点时，要连带删掉的**全部** id：自己 + 子孙（`id:` 前缀）+ 以及挂在它下面的新增节点（`parent` 链）。
 *
 * 前缀与 parent 两种关系都要走：生成物的层级用 id 前缀表达（`seg:1:1:m1`），
 * 手建的模块用 `parent` 表达（`n_xxx`），只认一种必然会漏。
 */
function withDescendants(id, doc) {
  const known = new Set([
    ...baseNodeIds(),
    ...Object.keys(doc.nodes ?? {}),
    ...(doc.addedNodes ?? []).map((item) => String(item.id)),
    ...(doc.removedNodes ?? []).map(String),
  ])
  const parentOf = new Map((doc.addedNodes ?? []).map((item) => [String(item.id), String(item.parent ?? '')]))

  const doomed = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const other of known) {
      if (doomed.has(other)) continue
      const byPrefix = [...doomed].some((root) => other.startsWith(`${root}:`))
      const byParent = doomed.has(parentOf.get(other) ?? '')
      if (byPrefix || byParent) {
        doomed.add(other)
        grew = true
      }
    }
  }
  return doomed
}

/** GET /api/chain-edits —— 读整份补丁（缺文件时回空的一份） */
chainEditsRouter.get('/', (_req, res, next) => {
  readChainEdits()
    .then((edits) => res.json({ edits }))
    .catch(next)
})

/** DELETE /api/chain-edits —— 还原：清空补丁（旧文件留 .bak） */
chainEditsRouter.delete('/', (_req, res, next) => {
  resetChainEdits()
    .then((edits) => res.json({ edits }))
    .catch(next)
})

/* ---------------- 模块 ---------------- */

/** POST /api/chain-edits/nodes —— 新建模块（parent 决定它落在哪个子图） */
chainEditsRouter.post('/nodes', (req, res, next) => {
  let node
  try {
    node = pickNewNode(req.body)
  } catch (error) {
    next(error)
    return
  }
  updateChainEdits((doc) => {
    if (doc.addedNodes.some((item) => item.id === node.id)) {
      throw fail(409, `模块 id 已经用过：${node.id}`)
    }
    return {
      ...doc,
      addedNodes: [...doc.addedNodes, node],
      // 之前删过同名 id 的，这一笔算撤销那次删除
      removedNodes: doc.removedNodes.filter((id) => id !== node.id),
    }
  })
    .then((edits) => res.status(201).json({ edits, node }))
    .catch(next)
})

/** PATCH /api/chain-edits/nodes/:id —— 改已有模块（也可改刚加进来的那个） */
chainEditsRouter.patch('/nodes/:id', (req, res, next) => {
  const id = req.params.id
  let patch
  try {
    patch = pickNodePatch(req.body)
  } catch (error) {
    next(error)
    return
  }
  updateChainEdits((doc) => {
    const added = doc.addedNodes.find((item) => item.id === id)
    if (added) {
      return {
        ...doc,
        addedNodes: doc.addedNodes.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      }
    }
    if (doc.removedNodes.includes(id)) throw fail(404, `模块已被删掉：${id}`)
    return { ...doc, nodes: { ...doc.nodes, [id]: { ...(doc.nodes[id] ?? {}), ...patch } } }
  })
    .then((edits) => res.json({ edits }))
    .catch(next)
})

/** DELETE /api/chain-edits/nodes/:id —— 删一个模块（生成物里没有的，直接把它从新增里摘掉） */
chainEditsRouter.delete('/nodes/:id', (req, res, next) => {
  const id = req.params.id
  updateChainEdits((doc) => {
    const doomed = withDescendants(id, doc)
    const hits = (value) => doomed.has(String(value))

    const addedNodes = doc.addedNodes.filter((item) => !hits(item.id))
    const addedEdges = doc.addedEdges.filter((edge) => !hits(edge.source) && !hits(edge.target))
    const nodes = Object.fromEntries(Object.entries(doc.nodes).filter(([key]) => !doomed.has(key)))
    const removedNodes = [...new Set([...doc.removedNodes, ...doomed])]
    /** 坐标也跟着清：留着只会让同名 id 重建时"飘"到旧位置，或让落盘文件带着死键一直长 */
    const positions = Object.fromEntries(Object.entries(doc.positions ?? {}).filter(([key]) => !doomed.has(key)))

    if (
      addedNodes.length === doc.addedNodes.length &&
      addedEdges.length === doc.addedEdges.length &&
      Object.keys(nodes).length === Object.keys(doc.nodes).length &&
      removedNodes.length === doc.removedNodes.length &&
      Object.keys(positions).length === Object.keys(doc.positions ?? {}).length
    ) {
      return doc
    }
    return { ...doc, nodes, addedNodes, addedEdges, removedNodes, positions }
  })
    .then((edits) => res.json({ edits }))
    .catch(next)
})

/**
 * **开关判据**：这个节点在当前开关取值下还在不在图上。
 *
 * 只认"一维门控"（`gate.vars` 一个变量 + 若干行候选值）：多变量门控还没在数据里出现过，
 * 硬猜会把"判不了"说成"隐藏"。判不了就返回 null——宁可说不知道，也不能谎报。
 */
function hiddenBy(node, values) {
  const gate = node?.gate
  if (!gate || !Array.isArray(gate.vars) || gate.vars.length !== 1 || !Array.isArray(gate.rows)) return null
  const name = String(gate.vars[0])
  if (values[name] === undefined) return null
  const rows = gate.rows.filter((row) => row?.active !== false)
  if (!rows.length) return null
  const current = String(values[name])
  const alive = rows.some((row) => (row.values ?? []).map(String).includes(current))
  return alive ? null : [name]
}

/**
 * GET /api/chain-edits/effective —— **这份图现在真正长什么样**（唯一口径）。
 *
 * 三份存储（基座产物 / 覆盖层 / 内存文档）合并的结果在这里算一次，其他人不许再各算一遍：
 * 页面、自检、脚本、我自己排查，都应该问这个接口，而不是去读 `data/chain-edits.json`
 * （那是落盘快照，可能是旧的），也不是去读生成物（那是基座，删掉的东西还在里面）。
 *
 * 查询串就是开关取值：`?PERTURB_ALGORITHM=LINEAR`。给了就按门控分 visible / hidden，
 * 没给就只按"删没删"分，`hidden` 为空。
 */
chainEditsRouter.get('/effective', async (req, res, next) => {
  try {
    /* `readChainEdits()` 返回的是 Promise：真相在协作文档里，读它是异步的。
       忘了 await 就会拿到一个 Promise，`edits.removedNodes` 全是 undefined——
       接口于是只报基座那 137 个、删除数永远 0，看着像"数据丢了"。 */
    const edits = await readChainEdits()
    const artifact = readGenerated()
    const removed = new Set((edits.removedNodes ?? []).map(String))
    const values = Object.fromEntries(Object.entries(req.query ?? {}).map(([key, value]) => [key, String(value)]))

    const merged = new Map()
    for (const node of basePools(artifact)) {
      const id = String(node.id)
      if (!id || removed.has(id)) continue
      merged.set(id, { ...node, ...(edits.nodes?.[id] ?? {}) })
    }
    for (const node of edits.addedNodes ?? []) {
      const id = String(node.id)
      if (!id || removed.has(id)) continue
      merged.set(id, node)
    }

    const visible = []
    const hidden = []
    for (const node of merged.values()) {
      const gate = hiddenBy(node, values)
      const entry = {
        id: String(node.id),
        label: String(node.label ?? node.id),
        parent: node.parent ? String(node.parent) : null,
        layer: node.layer ? String(node.layer) : null,
      }
      if (gate) hidden.push({ ...entry, gate })
      else visible.push(entry)
    }

    res.json({
      counts: { visible: visible.length, hidden: hidden.length, removed: removed.size, switches: Object.keys(values).length },
      values,
      visible,
      hidden,
      removed: [...removed],
    })
  } catch (error) {
    next(error)
  }
})

/* ---------------- 子图 ---------------- */

/**
 * POST /api/chain-edits/subgraphs —— 新建一个子图宿主（容器框）。
 *
 * 子图在数据里不是独立类型，"谁有下级谁就是子图"；这个接口只是把"建宿主 + 指定它挂在哪"
 * 合成一步，省掉"先建模块再改 parent"那两步顺序。
 */
chainEditsRouter.post('/subgraphs', (req, res, next) => {
  let node
  try {
    node = pickNewSubgraph(req.body)
  } catch (error) {
    next(error)
    return
  }
  updateChainEdits((doc) => {
    if (doc.addedNodes.some((item) => item.id === node.id)) {
      throw fail(409, `子图 id 已经用过：${node.id}`)
    }
    return {
      ...doc,
      addedNodes: [...doc.addedNodes, node],
      removedNodes: doc.removedNodes.filter((id) => id !== node.id),
    }
  })
    .then((edits) => res.status(201).json({ edits, node }))
    .catch(next)
})

/**
 * DELETE /api/chain-edits/subgraphs/:parentId —— **删掉一个子图**（它下面所有层级的模块）。
 *
 * 为什么不在界面上一个个删：子图是一棵树，逐个删会留下"删到一半"的中间态；
 * 而且深层的那些模块在别的页签里还开着，一个一个点根本点不全。
 *
 * 请求体给的是**整棵子树**的 id（由前端按 `parent` 收全）——服务端不读生成物，
 * 也不自己去推父子关系，只负责把这一批 id 写进补丁：
 *   · 手建的 → 从 `addedNodes` 里摘掉；
 *   · 生成物里的 → 记进 `removedNodes`；
 *   · 挂在它们身上的新箭头、边补丁一并清掉。
 */
chainEditsRouter.delete('/subgraphs/:parentId', (req, res, next) => {
  const parentId = String(req.params.parentId ?? '').trim()
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map((id) => String(id)).filter(Boolean))] : []
  if (!parentId) {
    next(fail(400, '缺少父模块 id'))
    return
  }
  if (ids.length === 0) {
    next(fail(400, '这个子图下没有可删的模块'))
    return
  }
  if (ids.includes(parentId)) {
    next(fail(400, '父模块自己不能算进要删的子树里'))
    return
  }

  const remove = new Set(ids)
  updateChainEdits((doc) => {
    const edges = {}
    for (const [id, patch] of Object.entries(doc.edges)) {
      const ends = String(id).split('->')
      if (ends.length === 2 && (remove.has(ends[0]) || remove.has(ends[1]))) continue
      edges[id] = patch
    }
    const nodes = { ...doc.nodes }
    for (const id of ids) delete nodes[id]
    return {
      ...doc,
      nodes,
      edges,
      addedNodes: doc.addedNodes.filter((item) => !remove.has(String(item.id))),
      addedEdges: doc.addedEdges.filter(
        (edge) => !remove.has(String(edge.source)) && !remove.has(String(edge.target)),
      ),
      /**
       * 手建的从 `addedNodes` 摘掉就够了，不必再记进 `removedNodes`——
       * 那份名单是给**生成物里的**模块用的，混进不存在的 id 只会越积越多。
       */
      removedNodes: [
        ...new Set([
          ...doc.removedNodes,
          ...ids.filter((id) => !doc.addedNodes.some((item) => String(item.id) === id)),
        ]),
      ],
    }
  })
    .then((edits) => res.json({ edits, removed: ids }))
    .catch(next)
})

/* ---------------- 容器（大框） ---------------- */

/**
 * POST /api/chain-edits/containers —— 建一个容器。
 *
 * 容器只负责"框住一批模块"，不参与语义：`type: 'group'`，默认挂在顶层。
 * 与 `/subgraphs` 是同一种数据（都是 `group` 节点），区别只是这个口子把
 * "框一批东西"说得更直白，且默认不挂在某个模块下面。
 */
chainEditsRouter.post('/containers', (req, res, next) => {
  let node
  try {
    node = pickNewContainer(req.body)
  } catch (error) {
    next(error)
    return
  }
  updateChainEdits((doc) => {
    if (doc.addedNodes.some((item) => item.id === node.id)) {
      throw fail(409, `容器 id 已经用过：${node.id}`)
    }
    return {
      ...doc,
      addedNodes: [...doc.addedNodes, node],
      removedNodes: doc.removedNodes.filter((id) => id !== node.id),
    }
  })
    .then((edits) => res.status(201).json({ edits, node }))
    .catch(next)
})

/**
 * DELETE /api/chain-edits/containers/:id —— **只拆框，不拆里面的东西**。
 *
 * 删一个容器有两种意思，这里取后者：
 *   · 连内容一起删 —— 那是 `/subgraphs/:id` 干的事；
 *   · 只拆掉框，把里面的模块交到上一层 —— 就是这个接口。
 *
 * 所以请求体要交清三样（服务端不读生成物，也不自己推父子）：
 *   · `childIds` —— 框里有哪些模块，按它们现在的 `parent` 收全；
 *   · `parent`   —— 框原来挂在哪（`null` = 顶层），子模块改挂到这里；
 *   · `edgeIds`  —— 连在这个框上的箭头，一并撤掉（可省略）。
 */
chainEditsRouter.delete('/containers/:id', (req, res, next) => {
  const id = String(req.params.id ?? '').trim()
  if (!id) {
    next(fail(400, '缺少容器 id'))
    return
  }
  const childIds = Array.isArray(req.body?.childIds)
    ? [...new Set(req.body.childIds.map((child) => String(child)).filter((child) => child && child !== id))]
    : []
  const targetParent = req.body?.parent === undefined || req.body.parent === null ? null : String(req.body.parent).trim() || null
  const edgeIds = Array.isArray(req.body?.edgeIds)
    ? [...new Set(req.body.edgeIds.map((edge) => String(edge)).filter(Boolean))]
    : []

  updateChainEdits((doc) => {
    const isAdded = doc.addedNodes.some((item) => String(item.id) === id)
    const movedChildren = new Set(childIds)
    const addedNodes = doc.addedNodes
      .filter((item) => String(item.id) !== id)
      /*
       * 手建的模块直接改它自己那一份：`nodes` 补丁只作用在生成物的节点上，
       * 对 `addedNodes` 里的条目不起作用——两处都写，才不会有"改了一半"的错觉。
       */
      .map((item) => (movedChildren.has(String(item.id)) ? { ...item, parent: targetParent } : item))
    const removedNodes = isAdded ? doc.removedNodes : [...new Set([...doc.removedNodes, id])]

    const nodes = { ...doc.nodes }
    delete nodes[id]
    // 框里的模块交到上一层：只记 `parent`，其余字段一个字不动
    for (const child of childIds) nodes[child] = { ...(nodes[child] ?? {}), parent: targetParent }

    const removeEdges = new Set(edgeIds)
    const addedEdges = doc.addedEdges.filter(
      (edge) => String(edge.source) !== id && String(edge.target) !== id && !removeEdges.has(String(edge.id)),
    )
    const removedEdges = [...new Set([...doc.removedEdges, ...edgeIds])]

    return { ...doc, addedNodes, removedNodes, addedEdges, removedEdges, nodes }
  })
    .then((edits) => res.json({ edits, moved: childIds }))
    .catch(next)
})

/* ---------------- 箭头 ---------------- */

/** POST /api/chain-edits/edges —— 新建箭头 */
chainEditsRouter.post('/edges', (req, res, next) => {
  let edge
  try {
    edge = pickNewEdge(req.body)
  } catch (error) {
    next(error)
    return
  }
  updateChainEdits((doc) => {
    if (doc.addedEdges.some((item) => item.id === edge.id)) {
      throw fail(409, `箭头 id 已经用过：${edge.id}`)
    }
    return {
      ...doc,
      addedEdges: [...doc.addedEdges, edge],
      removedEdges: doc.removedEdges.filter((id) => id !== edge.id),
    }
  })
    .then((edits) => res.status(201).json({ edits, edge }))
    .catch(next)
})

/** PATCH /api/chain-edits/edges/:id —— 改箭头（名称 / 类型 / 有向 / 端口 / 条件 / 备注） */
chainEditsRouter.patch('/edges/:id', (req, res, next) => {
  const id = req.params.id
  let patch
  try {
    patch = pickEdgePatch(req.body)
  } catch (error) {
    next(error)
    return
  }
  updateChainEdits((doc) => {
    const added = doc.addedEdges.find((item) => item.id === id)
    if (added) {
      return {
        ...doc,
        addedEdges: doc.addedEdges.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      }
    }
    if (doc.removedEdges.includes(id)) throw fail(404, `箭头已被删掉：${id}`)
    return { ...doc, edges: { ...doc.edges, [id]: { ...(doc.edges[id] ?? {}), ...patch } } }
  })
    .then((edits) => res.json({ edits }))
    .catch(next)
})

/**
 * POST /api/chain-edits/snapshot —— 给当前状态留一份快照（顶栏那颗按钮）
 *
 * 内容与坐标本来就会自动落盘，这条不负责"保存"，只负责**打一个可以回滚的点**：
 * 快照进 `data/history/chain-*.json`，与逐次改动共用同一套轮转。
 */
chainEditsRouter.post('/snapshot', (_req, res, next) => {
  snapshotChainSave()
    .then(() => res.json({ ok: true, savedAt: new Date().toISOString() }))
    .catch(next)
})

/**
 * PUT /api/chain-edits/positions —— 手动摆位
 *
 * 坐标与节点是同一份补丁，所以它有自己的写入口，而不是继续占一个
 * `/api/chain-layout` 的独立资源：那样坐标就永远享受不到历史快照与 `.bak`。
 *
 * body: `{ positions: { [nodeId]: {x, y} }, mode?: 'merge' | 'replace' }`
 */
chainEditsRouter.put('/positions', (req, res, next) => {
  const { positions, mode, snapshot } = req.body ?? {}
  if (positions !== undefined && (positions === null || typeof positions !== 'object')) {
    return res.status(400).json({ error: 'positions 必须是 { 节点id: {x, y} } 形式' })
  }
  if (mode !== undefined && mode !== 'merge' && mode !== 'replace') {
    return res.status(400).json({ error: "mode 只能是 'merge' 或 'replace'" })
  }
  /* `snapshot: false` 由前端自动落盘传进来：拖动不占历史额度，手动保存才留快照 */
  writeChainPositions(positions ?? {}, { mode: mode ?? 'merge', snapshot: snapshot !== false })
    .then((edits) => res.json({ edits, updated: Object.keys(edits.positions ?? {}).length }))
    .catch(next)
})

/** DELETE /api/chain-edits/edges/:id —— 删箭头 */
chainEditsRouter.delete('/edges/:id', (req, res, next) => {
  const id = req.params.id
  updateChainEdits((doc) => {
    if (doc.addedEdges.some((item) => item.id === id)) {
      return { ...doc, addedEdges: doc.addedEdges.filter((item) => item.id !== id) }
    }
    if (doc.removedEdges.includes(id)) return doc
    const { [id]: _dropped, ...rest } = doc.edges
    return { ...doc, edges: rest, removedEdges: [...doc.removedEdges, id] }
  })
    .then((edits) => res.json({ edits }))
    .catch(next)
})
