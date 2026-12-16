/**
 * **把生成物实体化进补丁层**（v1 → v2 迁移）。
 *
 * 为什么要有这一步：
 *   以前节点分两类——生成物里的"基座节点"和用户新建的"手建节点"。前者改名/改参数
 *   写进 `nodes[id]` 补丁表，后者整条存在 `addedNodes[]`。同一种东西两套写法，
 *   于是每次"核对一遍"都得记住看两处，漏一次就得出假结论（已经漏过三次）；
 *   删掉、改名、改参数在不同类节点上也走不同分支。
 *
 * 迁移之后：
 *   · **所有存活节点都在 `addedNodes` 里**，字段完整、形状一致；
 *   · `nodes` / `edges` 补丁表清空并永久停用；
 *   · 生成物只当"首次启动的种子"，运行时不再参与读写。
 *
 * 生成的 `version: 2` 是这次的标记，旧客户端读到它会忽略未知字段，不影响运行。
 */
import fs from 'node:fs'
import path from 'node:path'
import { ROOT_DIR } from './paths.mjs'

const GENERATED = path.join(ROOT_DIR, 'src', 'generated', 'physics-chain.json')

/** 生成物只读一次：迁移是启动时的动作，不需要反复解析 */
let baseCache = null

function readBase() {
  if (baseCache) return baseCache
  try {
    const raw = JSON.parse(fs.readFileSync(GENERATED, 'utf8'))
    const graph = raw.graph ?? raw
    baseCache = {
      nodes: [
        ...(graph.fields?.nodes ?? []).map((n) => ({ ...n, fromBase: 'fields' })),
        ...(graph.fields?.subgraph ?? []).map((n) => ({ ...n, fromBase: 'subgraph' })),
        ...(graph.nodes ?? []).map((n) => ({ ...n, fromBase: 'graph' })),
      ],
      edges: [
        ...(graph.fields?.edges ?? []).map((e) => ({ ...e, fromBase: 'fields' })),
        ...(graph.fields?.subgraphEdges ?? []).map((e) => ({ ...e, fromBase: 'subgraph' })),
        ...(graph.edges ?? []).map((e) => ({ ...e, fromBase: 'graph' })),
      ],
    }
  } catch (error) {
    console.warn('[graphify] 生成物读不出来，跳过实体化：', error?.message)
    baseCache = { nodes: [], edges: [] }
  }
  return baseCache
}

/**
 * 把一份 v1 补丁整理成 v2：基座节点/边全部展开进 `addedNodes` / `addedEdges`。
 *
 * 合并顺序：生成物 → 补丁表 → 已在 `addedNodes` 里的（后者优先），
 * 这样用户对基座节点的改名、改参数、改代码槽都不会丢。
 * 被删除的（`removedNodes`）不展开，维持"已删"状态。
 */
export function materializeEdits(doc) {
  const base = readBase()
  const removedNodes = new Set((doc.removedNodes ?? []).map(String))
  const removedEdges = new Set((doc.removedEdges ?? []).map(String))

  const nodes = new Map((doc.addedNodes ?? []).map((node) => [String(node.id), node]))
  const patches = doc.nodes ?? {}

  for (const node of base.nodes) {
    const id = String(node.id)
    if (removedNodes.has(id)) continue
    const patch = patches[id] ?? {}
    const existing = nodes.get(id)
    /*
     * 同一个 id 可能同时出现在多个数组里（例如 `seg:1` 既在 `graph.nodes` 又在 `fields.nodes`）。
     * 先遍历到的那份算"归属"（fields → subgraph → graph 的顺序），后面的只补字段、不抢主字段——
     * 否则主图那套块图的旧标题会把场图这份覆盖掉。
     */
    if (existing && existing.fromBase) {
      nodes.set(id, { ...node, ...patch, ...existing, id })
      continue
    }
    /* 顺序：基座 → 补丁表 → 已有节点，后两者优先 */
    nodes.set(id, { ...node, ...patch, ...(existing ?? {}), id })
  }
  /*
   * 补丁表里有、生成物里没有的 id（历史遗留的脏键）。
   * 照样并进来不丢数据，但标成 `orphan`：它不属于任何一层，渲染时会被跳过——
   * 以前这些键本来就不产生任何节点，迁移不该让它们突然冒出来。
   */
  for (const [id, patch] of Object.entries(patches)) {
    if (removedNodes.has(id)) continue
    const existing = nodes.get(id)
    nodes.set(id, existing ? { ...existing, ...patch } : { ...patch, id, fromBase: 'orphan' })
  }

  const edges = new Map((doc.addedEdges ?? []).map((edge) => [String(edge.id), edge]))
  const edgePatches = doc.edges ?? {}
  for (const edge of base.edges) {
    const id = String(edge.id)
    if (removedEdges.has(id)) continue
    const patch = edgePatches[id] ?? {}
    const existing = edges.get(id) ?? {}
    edges.set(id, { ...edge, ...patch, ...existing, id })
  }
  for (const [id, patch] of Object.entries(edgePatches)) {
    if (removedEdges.has(id)) continue
    const existing = edges.get(id)
    edges.set(id, existing ? { ...existing, ...patch } : { ...patch, id })
  }

  return {
    ...doc,
    version: 2,
    /* 空表：从这一刻起没有"补丁"这个概念，所有改动直接写在节点/边上 */
    nodes: {},
    edges: {},
    addedNodes: [...nodes.values()],
    addedEdges: [...edges.values()],
    materializedAt: new Date().toISOString(),
  }
}

/**
 * 需要迁移吗。
 *
 * 判据不能只看 `version`：真相在协作文档里，而 Y.Doc 只存六个键 + `updatedAt`，
 * `version` 不进去——每次重启都读回 1，会反复迁移、反复留快照。
 * 所以以"实体化标记"为准：`addedNodes` 里只要有一个带 `fromBase`，就是 v2。
 */
export function needsMaterialize(doc) {
  const nodes = doc?.addedNodes ?? []
  if (nodes.some((node) => node && node.fromBase)) return false
  return Number(doc?.version ?? 1) < 2
}
