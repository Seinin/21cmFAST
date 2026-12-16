/**
 * 物理链页的**手动修改层**：`data/chain-edits.json`。
 *
 * 为什么要这一层，而不是直接改真源或生成物：
 *   · 真源 `docs/notes/physics-chain/chain.json` 是从论文逐字转录的账本，改它等于改证据；
 *   · 生成物 `src/generated/physics-chain.json` 每次 `npm run build:chain` 都会重烘，
 *     写进去的东西下一次构建就没了。
 * 于是把手动修改单独存成一份"补丁"，运行时叠在生成物之上。删掉这个文件 = 一键还原。
 *
 * 补丁只有五种动作，覆盖"改一个、加一个、删一个"：
 *   nodes   { id: 字段子集 }     改已有模块
 *   edges   { id: 字段子集 }     改已有箭头
 *   addedNodes / addedEdges      新增（带完整字段）
 *   removedNodes / removedEdges  删除（只记 id）
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { CHAIN_EDITS_FILE, CHAIN_SNAPSHOT_LIMIT, HISTORY_DIR } from './paths.mjs'
import { applyEdits as applyToCollab, readEdits as readFromCollab } from './collab.mjs'
import { materializeEdits, needsMaterialize } from './materialize.mjs'

/**
 * 2：所有节点实体化进 `addedNodes`，不再有"基座 + 补丁表"两套写法。
 * 见 `materialize.mjs` 的说明——同一件事两种存法，是这一页反复出错的根。
 */
const EDIT_VERSION = 2

/** 读不出来或结构不对时，宁可回到空补丁——一份坏文件不该让整页打不开 */
export function emptyEdits() {
  return {
    version: EDIT_VERSION,
    updatedAt: new Date().toISOString(),
    nodes: {},
    edges: {},
    addedNodes: [],
    addedEdges: [],
    removedNodes: [],
    removedEdges: [],
    /* 手动摆位：与节点/边同一份补丁，享受同一套历史快照与备份 */
    positions: {},
  }
}

const fail = (status, message) => Object.assign(new Error(message), { status })
const text = (value, max) => String(value ?? '').trim().slice(0, max)

/**
 * 源码/文档引用（`refs`）：与画布页同一形状，最多 48 条。
 *
 * 行号一律**整数或 null**：null 表示"整文件级引用"——只挂"这个模块归这份文件管"，
 * 不限定行区间。同一个文件可以既有一条整文件引用、又有多条行区间引用（"文件下加行块"）。
 * `coreLine/coreEndLine` 是核心段，缺省时面板退化成从 `line` 起预览、不高亮。
 */
function pickRefs(input) {
  if (!Array.isArray(input)) throw fail(400, 'refs 必须是数组')
  const line = (value) => {
    if (value === null || value === undefined || value === '') return null
    const n = Math.trunc(Number(value))
    if (!Number.isFinite(n) || n <= 0) throw fail(400, '行号必须是正整数或 null')
    return n
  }
  return input.slice(0, 48).map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail(400, '每条引用必须是对象')
    const file = text(raw.file, 300)
    const docId = text(raw.docId, 240)
    if (!file && !docId) throw fail(400, '引用必须带 file 或 docId')
    return {
      docId,
      anchor: text(raw.anchor, 160),
      label: text(raw.label, 160),
      file,
      line: line(raw.line),
      endLine: line(raw.endLine),
      coreLine: line(raw.coreLine),
      coreEndLine: line(raw.coreEndLine),
    }
  })
}

/** 节点补丁的白名单：只收界面上真能改的那些字段，其余一律丢弃 */
export function pickNodePatch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw fail(400, '节点修改必须是一个对象')
  }
  const out = {}
  if (input.label !== undefined) {
    const label = text(input.label, 140)
    if (!label) throw fail(400, '模块名称不能为空')
    out.label = label
  }
  if (input.summary !== undefined) out.summary = text(input.summary, 600)
  if (input.formula !== undefined) out.formula = text(input.formula, 400)
  if (input.eq !== undefined) out.eq = text(input.eq, 200)
  if (input.type !== undefined) out.type = text(input.type, 40)
  if (input.conditional !== undefined) out.conditional = Boolean(input.conditional)
  // 模块级生效条件（真值表）；null = 无条件，一定在图上
  if (input.gate !== undefined) out.gate = pickGate(input.gate)
  /*
   * 取消「可选」＝这块**一定存在**，顺手把条件清掉：
   * "一定存在"与"只在某些开关组合下才存在"同时挂着，是两句互相打架的话。
   * 显式传了 gate 就按 gate 来，不猜。
   */
  if (input.conditional === false && input.gate === undefined) out.gate = null
  if (input.parent !== undefined) out.parent = input.parent === null ? null : text(input.parent, 80)
  /*
   * 层级必须**可改**：换框时若新框在另一层（主图 ↔ 子图页），只改 `parent` 不改 `layer`，
   * 模块就会落进一个不存在的页——主图那侧按 `layer` 把它过滤掉，子图页又只收
   * `parent === 当前焦点` 的节点，于是两页都不显示，而且不报任何错。
   * 白名单里少了这一项时，界面根本没办法把这种节点救回来。
   */
  if (input.layer !== undefined) {
    out.layer = input.layer === 'subgraph' ? 'subgraph' : 'surface'
  }
  if (input.position !== undefined) {
    const x = Number(input.position?.x)
    const y = Number(input.position?.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw fail(400, '坐标必须是 { x, y } 两个数字')
    out.position = { x, y }
  }
  if (input.inputParams !== undefined) {
    if (!Array.isArray(input.inputParams)) throw fail(400, 'inputParams 必须是字符串数组')
    out.inputParams = [...new Set(input.inputParams.map((name) => text(name, 80)).filter(Boolean))].slice(0, 64)
  }
  // 代码引用：整表替换（前端按"加一段/删一段"算出新数组再提交，不做增量协议）
  if (input.refs !== undefined) out.refs = pickRefs(input.refs)
  if (Object.keys(out).length === 0) throw fail(400, '没有可修改的字段')
  return out
}

/** 箭头补丁的白名单：与画布那张图的边字段同名，前端两处可以共用一套表单 */
export function pickEdgePatch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw fail(400, '箭头修改必须是一个对象')
  }
  const out = {}
  if (input.label !== undefined) {
    const label = text(input.label, 80)
    if (!label) throw fail(400, '箭头名称不能为空')
    out.label = label
  }
  if (input.type !== undefined) out.type = text(input.type, 40)
  if (input.directed !== undefined) out.directed = Boolean(input.directed)
  if (input.note !== undefined) out.note = text(input.note, 400)
  if (input.conditional !== undefined) out.conditional = Boolean(input.conditional)
  if (input.when !== undefined) out.when = text(input.when, 120)
  if (input.labelOn !== undefined) out.labelOn = Boolean(input.labelOn)
  /**
   * **产物清单**（这条边常驻交出去的量）：整份替换，去重、去空。
   * 带条件的产物不在这里——它们各挂在 `payloadGates` 的一组门控下。
   */
  if (input.delivers !== undefined) {
    if (!Array.isArray(input.delivers)) throw fail(400, 'delivers 必须是数组')
    const names = [...new Set(input.delivers.map((name) => text(name, 120)).filter(Boolean))]
    if (names.length > 64) throw fail(400, '一条边最多 64 个产物')
    out.delivers = names
  }
  // 边级门控（真值表）；null = 取消门控，回到"无条件生效"
  if (input.gate !== undefined) out.gate = pickGate(input.gate)
  if (input.payloadGates !== undefined) out.payloadGates = pickPayloadGates(input.payloadGates)
  for (const key of ['sourcePort', 'targetPort']) {
    if (input[key] === undefined) continue
    const port = input[key]
    if (port !== null && !['n', 'e', 's', 'w'].includes(port)) {
      throw fail(400, `${key} 只能是 n / e / s / w 或 null`)
    }
    out[key] = port
  }
  if (Object.keys(out).length === 0) throw fail(400, '没有可修改的字段')
  return out
}

/**
 * **手动门控**（真值表）：若干开关变量 + 每行一组取值对应的生效与否。
 *
 * 形状：
 *   { vars: ["USE_TS_FLUCT","USE_MINI_HALOS"],
 *     rows: [{ values: [1,1], active: true }, { values: [1,0], active: false }, ...] }
 *
 * 为什么用行而不是位掩码：这份数据要能被人直接读、直接改（也会被脚本生成），
 * `[1,0] → false` 一眼看得懂，`table[2] = 0` 要去数二进制。
 *
 * 变量两种写法（求值见 `src/lib/chainGates.ts`）：
 *   · `USE_TS_FLUCT` —— 布尔开关，按开/关折算；
 *   · `PERTURB_ALGORITHM=2LPT` —— 枚举开关取某个值，相等为 1。
 *
 * 语义只有一条：**列出来的组合就是生效的组合**，没列的一律不生效。
 *
 * 校验的是**自洽**：变量不重复、每行长度与变量数一致、取值只有 0/1、
 * 行不重复、行数不超过 2^n。它不校验变量名是否真是 21cmFAST 的参数——
 * 那是生成物与真源的事，补丁层不替它们做主。
 */
function pickGate(input) {
  if (input === null) return null
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw fail(400, '门控必须是对象（或 null 表示取消门控）')
  }
  const vars = (Array.isArray(input.vars) ? input.vars : [])
    .map((item) => text(item, 80))
    .filter(Boolean)
  if (!vars.length) throw fail(400, '门控至少要一个开关变量')
  if (vars.length > 4) throw fail(400, '门控开关最多 4 个（各开关档数之积会炸）')
  if (new Set(vars).size !== vars.length) throw fail(400, '门控变量不能重复')

  const rows = []
  const seen = new Set()
  for (const row of Array.isArray(input.rows) ? input.rows : []) {
    // 行里存的是**取值本身**：枚举是字符串，布尔是 true/false，数字照收
    const values = Array.isArray(row?.values)
      ? row.values.map((value) => {
          if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
          throw fail(400, `真值表里的取值只能是字符串 / 数字 / 布尔：${JSON.stringify(value)}`)
        })
      : []
    if (values.length !== vars.length) {
      throw fail(400, `真值表有一行的变量个数不是 ${vars.length}：${JSON.stringify(row?.values ?? null)}`)
    }
    const key = JSON.stringify(values)
    if (seen.has(key)) throw fail(400, `真值表有重复行：${key}`)
    seen.add(key)
    // 缺省即生效：这张表的语义是"列出来的组合就是生效的组合"，`active` 只用来显式留一行关着的
    rows.push({ values, active: row.active === undefined ? true : Boolean(row.active) })
  }
  /**
   * 允许一行都没有：**没有分支 = 一定生效**（默认状态）。
   * 这条是"新建一个门控"与"暂时还不划分支"两件事的公共形态，
   * 挡掉它的话，界面上加一个变量就会被 400 打回来。
   */
  if (rows.length > 256) throw fail(400, '真值表最多 256 行')
  return { vars, rows }
}

/**
 * **载荷级门控**：这条边上某些交付量在什么组合下才真的交出去。
 *
 * 一条边可以有好几组（各自一组开关），形状是 `[{ names, vars, rows }, …]`。
 * 与现有的生成物字段 `deliversGated`（`{names, gate}`，只挂一个开关）是同一件事的推广：
 * `gate: "P"` 等价于 `vars:["P"], rows:[{values:[1],active:true},{values:[0],active:false}]`。
 */
function pickPayloadGates(input) {
  if (input === undefined) return undefined
  if (input === null) return []
  if (!Array.isArray(input)) throw fail(400, 'payloadGates 必须是数组')
  return input.map((item) => {
    const names = (Array.isArray(item?.names) ? item.names : [])
      .map((name) => text(name, 80))
      .filter(Boolean)
    if (!names.length) throw fail(400, '每组载荷门控至少要一个量名')
    const gate = pickGate(item)
    if (!gate) throw fail(400, '载荷门控不能为 null（没有门控就别写这条）')
    return { names: [...new Set(names)], ...gate }
  })
}

/** 新增节点：必填 name 与 parent（parent 决定它属于哪个子图） */
export function pickNewNode(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw fail(400, '新模块必须是一个对象')
  }
  const label = text(input.label, 140)
  if (!label) throw fail(400, '模块名称不能为空')
  const node = {
    id: text(input.id, 80) || `n_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
    label,
    type: text(input.type, 40) || 'process',
    summary: text(input.summary, 600),
    parent: input.parent === null ? null : text(input.parent, 80) || null,
    /**
     * 这个模块属于哪一层：`surface`（主图）还是 `subgraph`（某个子图页）。
     *
     * 不能拿 `parent` 反推——主图上的模块**也**可以挂在框里（`seg:1:1` 就挂在 `seg:1` 下）。
     * 拿 parent 推断会让"放进容器"的模块从主图上消失，所以由创建时的那一页显式给出。
     */
    layer: input.layer === 'subgraph' ? 'subgraph' : 'surface',
    inputParams: Array.isArray(input.inputParams)
      ? [...new Set(input.inputParams.map((name) => text(name, 80)).filter(Boolean))].slice(0, 64)
      : [],
  }
  if (input.position) {
    const x = Number(input.position?.x)
    const y = Number(input.position?.y)
    if (Number.isFinite(x) && Number.isFinite(y)) node.position = { x, y }
  }
  return node
}

/**
 * 新增**子图**：一个能装模块的框（`type: 'group'`）。
 *
 * 为什么单独一个构造函数：子图在这一套数据里不是独立实体，而是"有下级节点的节点"。
 * 但一步一步先建普通模块、再改 `parent` 才能凑出一个空子图，顺序很容易做反
 * （先把模块建在主图上，再想把它挪进去，就多出一次移动）。这里一次给出宿主。
 */
export function pickNewSubgraph(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw fail(400, '新子图必须是一个对象')
  }
  const label = text(input.label, 140)
  if (!label) throw fail(400, '子图名称不能为空')
  const node = {
    id: text(input.id, 80) || `g_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
    label,
    type: 'group',
    summary: text(input.summary, 600),
    parent: input.parent === null ? null : text(input.parent, 80) || null,
    layer: input.layer === 'subgraph' ? 'subgraph' : 'surface',
    inputParams: [],
  }
  /**
   * **落点**：不记的话新框在图上是"没有坐标"的节点，画布会把它丢在原点附近，
   * 缩放或平移过之后就成了"建了却看不见"。与模块用的是同一套判断。
   */
  if (input.position) {
    const x = Number(input.position?.x)
    const y = Number(input.position?.y)
    if (Number.isFinite(x) && Number.isFinite(y)) node.position = { x, y }
  }
  return node
}

/**
 * **容器**（大框）：只作分组、不参与语义的装饰节点。
 *
 * 与 `pickNewSubgraph` 的区别只在默认值：容器默认挂在顶层（`parent: null`），
 * 而子图宿主默认跟着某个模块走。类型都是 `group`——数据里"框"只有这一种。
 */
export function pickNewContainer(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw fail(400, '新容器必须是一个对象')
  }
  const label = text(input.label, 140)
  if (!label) throw fail(400, '容器名称不能为空')
  const node = {
    id: text(input.id, 80) || `g_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
    label,
    type: 'group',
    summary: text(input.summary, 600),
    parent: input.parent === null || input.parent === undefined ? null : text(input.parent, 80) || null,
    layer: input.layer === 'subgraph' ? 'subgraph' : 'surface',
    inputParams: [],
  }
  if (input.position) {
    const x = Number(input.position?.x)
    const y = Number(input.position?.y)
    if (Number.isFinite(x) && Number.isFinite(y)) node.position = { x, y }
  }
  return node
}

export function pickNewEdge(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw fail(400, '新箭头必须是一个对象')
  }
  const source = text(input.source, 80)
  const target = text(input.target, 80)
  const label = text(input.label, 80)
  if (!source || !target) throw fail(400, '箭头的起点与终点不能为空')
  /*
   * 关系名**不是必填**：新建关系时对话框里已经不填它了（名字要在属性面板里改）。
   * 编辑已有关系仍可带 label，所以这里只做长度裁剪，不拦空串。
   */
  return {
    id: text(input.id, 80) || `e_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
    source,
    target,
    label,
    type: text(input.type, 40) || 'depends',
    directed: input.directed ?? true,
    note: text(input.note, 400),
    sourcePort: ['n', 'e', 's', 'w'].includes(input.sourcePort) ? input.sourcePort : null,
    targetPort: ['n', 'e', 's', 'w'].includes(input.targetPort) ? input.targetPort : null,
    conditional: Boolean(input.conditional),
    ...(input.gate !== undefined ? { gate: pickGate(input.gate) } : {}),
    ...(input.payloadGates !== undefined
      ? { payloadGates: pickPayloadGates(input.payloadGates) }
      : {}),
  }
}

/* ---------------- 落盘：串行 + 原子替换 ---------------- */

let queue = Promise.resolve()

function serialize(task) {
  const run = queue.then(task, task)
  queue = run.catch(() => {})
  return run
}

/** 每个进程只迁移一次 */
let materialized = false

/**
 * v1 → v2：把生成物里的基座节点展开进 `addedNodes`，之后只剩一种节点。
 *
 * 失败不抛：迁移是"让数据更好用"，不该让页面打不开。真失败了就按旧格式继续跑，
 * 下次启动再试（`materialized` 只在成功后才置真）。
 */
async function ensureMaterialized(doc) {
  if (!needsMaterialize(doc)) {
    materialized = true
    return doc
  }
  if (materialized) return doc
  try {
    const next = materializeEdits(doc)
    console.log(
      `[graphify] 数据升级到 v2：节点 ${doc.addedNodes.length} → ${next.addedNodes.length}，` +
        `并入补丁 ${Object.keys(doc.nodes ?? {}).length} 节点 / ${Object.keys(doc.edges ?? {}).length} 箭头`,
    )
    const saved = await saveEditsRaw(next, { snapshot: true })
    materialized = true
    return saved
  } catch (error) {
    console.error('[graphify] 实体化失败，按旧格式继续：', error?.message)
    return doc
  }
}

/** 读补丁：文件不存在 / 坏掉都返回空补丁，并把坏文件留一份 `.bad` 备查（**不进队列**，供内部组合） */
async function loadEditsRaw() {
  /*
   * 真相在协作文档里：进程内所有写入都先进 Y.Doc，再落盘。
   * 直接读文件会在「协作客户端刚改完、防抖还没落盘」的 600ms 里读到旧内容，
   * 于是下一次 REST 写入会把别人的改动顶掉。
   */
  try {
    const live = readFromCollab()
    /* 版本号必须取**源数据**的：`emptyEdits()` 现在是 v2，叠上来会掩盖真实的 v1 */
    return ensureMaterialized({ ...emptyEdits(), ...live, version: Number(live?.version ?? 1) })
  } catch (error) {
    console.warn('[graphify] 协作文档读不出来，退回文件：', error?.message)
  }
  try {
      const raw = await fs.readFile(CHAIN_EDITS_FILE, 'utf8')
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('不是对象')
      return ensureMaterialized({
        ...emptyEdits(),
        ...parsed,
        version: Number(parsed.version ?? 1),
        nodes: parsed.nodes && typeof parsed.nodes === 'object' ? parsed.nodes : {},
        edges: parsed.edges && typeof parsed.edges === 'object' ? parsed.edges : {},
        addedNodes: Array.isArray(parsed.addedNodes) ? parsed.addedNodes : [],
        addedEdges: Array.isArray(parsed.addedEdges) ? parsed.addedEdges : [],
        removedNodes: Array.isArray(parsed.removedNodes) ? parsed.removedNodes : [],
        removedEdges: Array.isArray(parsed.removedEdges) ? parsed.removedEdges : [],
      })
    } catch (error) {
      if (error?.code === 'ENOENT') return emptyEdits()
      // 结构坏了：留证据、回空补丁，页面照常打开
      await fs
        .readFile(CHAIN_EDITS_FILE, 'utf8')
        .then((raw) => fs.writeFile(`${CHAIN_EDITS_FILE}.bad`, raw, 'utf8'))
        .catch(() => {})
    console.warn('[graphify] 物理链修改层读不出来，按空补丁处理：', error?.message)
    return emptyEdits()
  }
}

/**
 * **保存动作**（按下顶栏保存 / Ctrl+S）留一份快照：补丁 + 手动摆放一起存。
 *
 * 为什么按保存也要留：改完一堆模块再按保存，是"我要把这个状态记下来"的信号；
 * 如果只有逐次改动留下的碎片，人找不到"我保存的那个时刻"。
 * 与逐次快照同一套轮转（`CHAIN_SNAPSHOT_LIMIT`），文件名同样是 `chain-*`。
 */
export async function snapshotChainSave() {
  const bundle = {
    reason: 'chain:save',
    savedAt: new Date().toISOString(),
    edits: await loadEditsRaw(),
    /* 坐标已经住在 `edits.positions` 里，这个字段只为兼容旧快照读取而留空 */
    layout: null,
  }
  await writeChainSnapshotFile(bundle)
}

/** 写一份链快照文件并轮转（内部用，失败只告警） */
async function writeChainSnapshotFile(bundle) {
  try {
    await fs.mkdir(HISTORY_DIR, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const name = `chain-${stamp}-${randomUUID().slice(0, 4)}.json`
    await fs.writeFile(path.join(HISTORY_DIR, name), JSON.stringify(bundle, null, 2), 'utf8')
    await pruneChainSnapshots()
  } catch (error) {
    console.warn('[graphify] 物理链快照没写成：', error?.message)
  }
}

/**
 * 把**写盘前**的补丁内容存成一份快照。
 *
 * 失败不报错：历史是附加品，写不进去也不该把这次正经的修改一起挡下来。
 */
async function snapshotChain(before) {
  await writeChainSnapshotFile({
    reason: 'chain:edit',
    savedAt: new Date().toISOString(),
    edits: JSON.parse(before),
  })
}

/** 链补丁的快照只留最近 `CHAIN_SNAPSHOT_LIMIT` 份，旧的删掉 */
async function pruneChainSnapshots() {
  const entries = await fs.readdir(HISTORY_DIR).catch(() => [])
  const names = entries.filter((name) => name.startsWith('chain-') && name.endsWith('.json')).sort()
  const overflow = names.length - CHAIN_SNAPSHOT_LIMIT
  if (overflow <= 0) return
  await Promise.all(
    names.slice(0, overflow).map((name) => fs.unlink(path.join(HISTORY_DIR, name)).catch(() => {})),
  )
}

/**
 * 回滚：把一份快照里的补丁整份写回去。
 * 回滚本身也会先快照当前状态（`saveEditsRaw` 里那一层），所以回滚完还能再回滚回来。
 */
export async function restoreChainSnapshot(snapshotPath) {
  const raw = await fs.readFile(snapshotPath, 'utf8')
  const parsed = JSON.parse(raw)
  if (!parsed?.edits) throw Object.assign(new Error('快照里没有补丁内容'), { status: 400 })
  /*
   * 版面与补丁现在是一份东西：`edits.positions` 跟着一起回去，不需要单独还原。
   *
   * 旧快照把坐标放在 `layout.positions`（那时还是两个文件）。读到时补进 edits，
   * 这样回滚一份 11-08 之前的快照也能把位置带回来。
   */
  const restore = { ...parsed.edits }
  if (!restore.positions && parsed.layout?.positions) restore.positions = parsed.layout.positions
  return serialize(async () => saveEditsRaw(restore))
}

/** 写补丁（**不进队列**）：先留 `.bak`，再 `.tmp` + rename 原子替换 */
async function saveEditsRaw(doc, { snapshot = true } = {}) {
  const next = { ...emptyEdits(), ...doc, version: EDIT_VERSION, updatedAt: new Date().toISOString() }
  const payload = `${JSON.stringify(next, null, 2)}\n`
  await fs.mkdir(path.dirname(CHAIN_EDITS_FILE), { recursive: true })
  const before = await fs.readFile(CHAIN_EDITS_FILE, 'utf8').catch(() => null)
  if (before) {
    await fs.writeFile(`${CHAIN_EDITS_FILE}.bak`, before, 'utf8')
    /*
     * **每次写盘前留一份历史**：`.bak` 只记得住"上一版"，越过一次就没了；
     * 而这一页改得勤（拖一个开关、删一个产物都是一次写），只留一份等于没有历史。
     * 快照进 `data/history/chain-*.json`，与工程图那份并排，面板里按类型分开列。
     *
     * `snapshot: false` 只给"拖动自动落盘"用：拖一下位置就留一份历史，
     * 会在几分钟内把 10 份的额度刷满，把真正改节点的历史挤掉。
     * 坐标仍会写 `.bak`，手动保存时照样留快照。
     */
    if (snapshot) await snapshotChain(before)
  }
  await fs.writeFile(`${CHAIN_EDITS_FILE}.tmp`, payload, 'utf8')
  await fs.rename(`${CHAIN_EDITS_FILE}.tmp`, CHAIN_EDITS_FILE)
  /* 同步进 Y.Doc：别人开着的页面会立刻收到这一笔 */
  applyToCollab(next)
  return next
}

/** 对外：读一次补丁 */
export function readChainEdits() {
  return serialize(loadEditsRaw)
}

/**
 * 读 → 改 → 写，整段占住队列。
 *
 * 分开调用 read/write 会让两个并发请求都基于同一份旧补丁改，后写的把先写的抹掉。
 */
export function updateChainEdits(mutator, { snapshot = true } = {}) {
  return serialize(async () => {
    const current = await loadEditsRaw()
    const next = (await mutator(current)) || current
    return saveEditsRaw(next, { snapshot })
  })
}

/**
 * 写手动摆位。
 *
 * `mode='replace'` 是"恢复默认摆放"：整份坐标清空；默认 merge 只覆盖给出的那几个 id。
 * 与节点一样走 `updateChainEdits`——同一个串行队列、同一份历史快照：
 * 位置改坏了也能像改错节点一样回滚。
 */
export function writeChainPositions(rawPositions, { mode = 'merge', snapshot = true } = {}) {
  return updateChainEdits((edits) => {
    const clean = {}
    for (const [rawId, point] of Object.entries(rawPositions ?? {})) {
      const id = String(rawId).trim()
      if (!id || id.length > 120) continue
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) continue
      clean[id] = { x: Math.round(point.x), y: Math.round(point.y) }
    }
    return {
      ...edits,
      positions: mode === 'replace' ? clean : { ...(edits.positions ?? {}), ...clean },
    }
  }, { snapshot })
}

/** 清空补丁（还原生成物）：旧文件留一份 `.bak` 而不是直接删掉 */
export function resetChainEdits() {
  return updateChainEdits(() => emptyEdits())
}
