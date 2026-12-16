/**
 * **每个模块一篇文档**：把物理链的模块树落成 `docs/notes/physics-chain/modules/` 下的文件树。
 *
 * 目录形状照抄模块树：
 *
 *   modules/
 *     初始条件.md
 *     初始条件/            ← 它的子图
 *       密度场.md
 *       密度场/
 *         网格滤波.md
 *
 * 三条规矩：
 *   · **新建就是新建**：同名已存在时加 `-2`、`-3`，绝不覆盖、也绝不"打开已有的那个"；
 *   · **不写任何模板正文**：新建出来是空文件，正文由人自己写；
 *   · 父模块的文档里有一段**自动维护**的子树索引（`chain-docs:children` 标记之间），
 *     每次新建/删除后就重写这一段；标记之外一个字都不动。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { MD_DIR } from './paths.mjs'
import { resolveDocId } from './mdIndex.mjs'

/** 模块文档的落点：与真源 `chain.json` 分开，避免"数据"和"笔记"混在一个目录里 */
export const CHAIN_DOCS_ROOT = path.join(MD_DIR, 'physics-chain', 'modules')

/** 删除的文档挪到这里（notes 之外，所以不会再被文档列表扫到） */
const TRASH_ROOT = path.join(path.dirname(MD_DIR), '.trash')

const BLOCK_BEGIN = '<!-- chain-docs:children:begin -->'
const BLOCK_END = '<!-- chain-docs:children:end -->'

/** 文件名里不能出现的字符换成连字符；其余原样（中文名照用，VSCode 里看得懂） */
export function safeDocName(label) {
  const cleaned = String(label ?? '')
    .replace(/[\\/:*?"<>|\n\r\t]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 80)
  return cleaned || '未命名模块'
}

/**
 * 从节点表建树。父不在表里的（比如虚拟根）当**顶层**处理——
 * 否则整棵树会因为一个不认识的父 id 全部落空。
 */
function treeOf(nodes) {
  const byId = new Map()
  for (const node of nodes) {
    if (!node?.id) continue
    byId.set(String(node.id), {
      id: String(node.id),
      label: String(node.label ?? node.name ?? node.id),
      parent: node.parent ? String(node.parent) : '',
      children: [],
    })
  }
  for (const node of byId.values()) {
    if (node.parent && byId.has(node.parent)) byId.get(node.parent).children.push(node)
  }
  for (const node of byId.values()) {
    node.children.sort((a, b) => a.label.localeCompare(b.label, 'zh-Hans-CN'))
  }
  return byId
}

function ancestorsOf(tree, id) {
  const out = []
  let cursor = tree.get(String(id))
  const guard = new Set()
  while (cursor?.parent && tree.has(cursor.parent) && !guard.has(cursor.parent)) {
    guard.add(cursor.parent)
    cursor = tree.get(cursor.parent)
    out.unshift(cursor.label)
  }
  return out
}

function descendantsOf(tree, id, depth = 1, out = []) {
  const node = tree.get(String(id))
  for (const child of node?.children ?? []) {
    out.push({ id: child.id, label: child.label, depth })
    descendantsOf(tree, child.id, depth + 1, out)
  }
  return out
}

/** 这个模块的文档放在哪个目录、主文件叫什么（不含扩展名） */
function locationOf(tree, id) {
  const node = tree.get(String(id))
  const dirs = [...ancestorsOf(tree, id), node.label].map(safeDocName)
  return {
    dir: path.join(CHAIN_DOCS_ROOT, ...dirs.slice(0, -1)),
    stem: dirs[dirs.length - 1],
    label: node.label,
  }
}

/**
 * 这个模块**已有的所有文档**（主文件 + `-2`、`-3` 编号副本），按名字排。
 *
 * 只认 `<stem>.md` 与 `<stem>-数字.md`：同级还有个叫「密度场2」的模块时，
 * 它的 `密度场2.md` 不会被算进「密度场」的副本里。
 */
async function docsOf(tree, id) {
  const { dir, stem } = locationOf(tree, id)
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => name === `${stem}.md` || new RegExp(`^${escapeRegExp(stem)}-\\d+\\.md$`).test(name))
    .sort((a, b) => docIndexOf(a, stem) - docIndexOf(b, stem))
    .map((name) => path.join(dir, name))
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `名字.md` → 1，`名字-2.md` → 2（按数字排，不是字典序：否则 -10 会排在 -2 前面） */
function docIndexOf(fileName, stem) {
  const middle = fileName.slice(0, -3).slice(stem.length)
  if (!middle) return 1
  const digits = middle.replace(/^-/, '')
  return Number.parseInt(digits, 10) || 2
}

/** 下一个没被占用的文件名：`黑洞.md` → `黑洞-2.md` → `黑洞-3.md` */
async function nextFreePath(tree, id) {
  const { dir, stem } = locationOf(tree, id)
  for (let index = 1; index < 500; index += 1) {
    const abs = path.join(dir, index === 1 ? `${stem}.md` : `${stem}-${index}.md`)
    const occupied = await fs
      .access(abs)
      .then(() => true)
      .catch(() => false)
    if (!occupied) return abs
  }
  throw Object.assign(new Error('同名文档太多了，换一个名字'), { status: 409 })
}

/** 刷新一个模块文档里的子树索引（文件不存在就跳过） */
async function refreshIndex(tree, id) {
  const docs = await docsOf(tree, id)
  if (docs.length === 0) return null
  const selfPath = docs[0]

  const entries = []
  for (const child of descendantsOf(tree, id)) {
    for (const abs of await docsOf(tree, child.id)) {
      entries.push({ label: child.label, depth: child.depth, path: abs })
    }
  }

  const before = await fs.readFile(selfPath, 'utf8').catch(() => null)
  if (before === null) return null
  /**
   * 没有下级文档、文件里也还没有索引段 → 一个字都不写。
   * 新建出来的文档必须是**空文件**：模板正文（标题、输入/处理/输出小节）由人自己写。
   */
  if (entries.length === 0 && !before.includes(BLOCK_BEGIN)) return null
  const after = withIndex(before, entries, selfPath)
  if (after === before) return null
  await fs.writeFile(selfPath, after, 'utf8')
  return selfPath
}

/**
 * 把标记之间的段落换成当前子树索引；没有标记就追加一段。
 *
 * 正文是空文件时这里就是"整篇只有一段索引"——父模块"继承子图文档"靠的就是它，
 * 而**不往文件里写任何模板散文**。
 */
function withIndex(content, entries, selfPath) {
  const lines = [BLOCK_BEGIN, '## 子图文档', '']
  if (entries.length === 0) {
    lines.push('_（还没有下级模块的文档）_')
  } else {
    for (const entry of entries) {
      const relative = path.relative(path.dirname(selfPath), entry.path).split(path.sep).join('/')
      const indent = '  '.repeat(entry.depth - 1)
      // 不编码：VSCode 里点开中文路径原样可读；只有含空格才需要尖括号
      const link = /[\s<>]/.test(relative) ? `<${relative}>` : relative
      lines.push(`${indent}- [${entry.label}](${link})`)
    }
  }
  lines.push('', BLOCK_END)
  const block = lines.join('\n')

  const begin = content.indexOf(BLOCK_BEGIN)
  const end = content.indexOf(BLOCK_END)
  if (begin >= 0 && end > begin) {
    return `${content.slice(0, begin)}${block}${content.slice(end + BLOCK_END.length)}`
  }
  const trimmed = content.replace(/\s*$/, '')
  return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`
}

/**
 * 只查：这个模块现在有哪些文档（不建任何文件）。
 *
 * 认的是**文件名 = 模块名**。名字对不上时（模块叫「容器初始化」、文件叫「盒子初始化.md」），
 * 只报"还没有文档"会让人以为文件丢了——所以顺带把**同一目录下的其它 .md** 也交出去，
 * 界面上列成"同目录下还有"，点开就能看。
 */
/**
 * 改名时**把文档一起搬走**。
 *
 * 文件路径是从模块名推出来的，模块一改名，原来那篇就落在"旧名字"底下：
 * 界面上会变回"还没有文档"，人在磁盘上找到它也未必能跟这个模块对上号。
 * 所以改名这件事不能只改节点，得同时改：
 *   1. 主文件与 `-2`、`-3` 副本（`旧名.md` → `新名.md`）；
 *   2. 以它为名的子目录（更深层的文档跟着目录整体搬，不用逐个改）；
 *   3. 各祖先文档里那段子树索引（链接里写着旧路径）。
 *
 * `nodes` 传**改名后**的树，`fromLabel` 是改之前的名字——旧路径由它重算，
 * 不靠磁盘上的启发式去找。
 */
export async function renameModuleDocs({ nodes, nodeId, fromLabel }) {
  const tree = treeOf(nodes ?? [])
  const id = String(nodeId ?? '')
  if (!tree.has(id)) throw Object.assign(new Error('没有这个模块'), { status: 404 })
  const node = tree.get(id)
  const before = String(fromLabel ?? '').trim()
  if (!before) throw Object.assign(new Error('缺少原模块名 fromLabel'), { status: 400 })

  const oldTree = treeOf((nodes ?? []).map((item) => (String(item.id) === id ? { ...item, label: before } : item)))
  const oldLoc = locationOf(oldTree, id)
  const newLoc = locationOf(tree, id)
  if (oldLoc.dir === newLoc.dir && oldLoc.stem === newLoc.stem) return { moved: [] }

  const relative = (abs) => path.relative(MD_DIR, abs).split(path.sep).join('/')
  const moved = []

  await fs.mkdir(newLoc.dir, { recursive: true })

  // 1) 主文件与编号副本
  for (const abs of await docsOf(oldTree, id)) {
    const index = docIndexOf(path.basename(abs), oldLoc.stem)
    let target = path.join(newLoc.dir, index === 1 ? `${newLoc.stem}.md` : `${newLoc.stem}-${index}.md`)
    // 目标已存在（另一个模块刚好叫新名字）：顺着编号往后让，不覆盖任何人的东西
    for (let n = 2; ; n += 1) {
      const taken = await fs.access(target).then(() => true).catch(() => false)
      if (!taken) break
      target = path.join(newLoc.dir, `${newLoc.stem}-${n}.md`)
    }
    await fs.rename(abs, target)
    moved.push({ from: relative(abs), to: relative(target) })
  }

  // 2) 以旧名为名的子目录：整体搬过去，子模块文档跟着走
  const oldDirPath = path.join(oldLoc.dir, oldLoc.stem)
  const newDirPath = path.join(newLoc.dir, newLoc.stem)
  const hasChildDir = await fs.access(oldDirPath).then(() => true).catch(() => false)
  if (hasChildDir) {
    await fs.mkdir(path.dirname(newDirPath), { recursive: true })
    let finalDir = newDirPath
    for (let n = 2; ; n += 1) {
      const taken = await fs.access(finalDir).then(() => true).catch(() => false)
      if (!taken) break
      finalDir = `${newDirPath}-${n}`
    }
    await fs.rename(oldDirPath, finalDir)
    moved.push({ from: relative(oldDirPath), to: relative(finalDir) })
  }

  // 3) 祖先文档里的子树索引重建（顺序从近到远，父文档先对，祖父再引用父）
  const ancestorIds = []
  const guard = new Set()
  let cursor = tree.get(id)
  while (cursor?.parent && tree.has(cursor.parent) && !guard.has(cursor.parent)) {
    guard.add(cursor.parent)
    cursor = tree.get(cursor.parent)
    ancestorIds.unshift(cursor.id)
  }
  for (const ancestorId of ancestorIds.reverse()) await refreshIndex(tree, ancestorId)

  return { moved, docs: (await docsOf(tree, id)).map(relative) }
}

export async function listModuleDocs({ nodes, nodeId }) {
  const tree = treeOf(nodes ?? [])
  const target = String(nodeId ?? '')
  if (!tree.has(target)) return { docs: [], nearby: [] }
  const docs = await docsOf(tree, target)
  const { dir, stem } = locationOf(tree, target)
  /*
   * **一个模块只有一篇文档**（同名不许有第二篇）。
   *
   * 所以这里既不列"同目录下还有的别的 .md"（那只是名字对不上时的兜底，现在不再兜），
   * 也不再算"下一个可用编号"——`planned` 就是这个名字本身。
   * 历史上留下的 `-2`、`-3` 仍会出现在 `docs` 里，让人能打开/删掉它们。
   */
  return {
    docs: docs.map((abs) => path.relative(MD_DIR, abs).split(path.sep).join('/')),
    planned: path.relative(MD_DIR, path.join(dir, `${stem}.md`)).split(path.sep).join('/'),
  }
}

/**
 * 新建一篇模块文档。
 *
 * **永远是新的**：同名已存在就加编号，不去认领、不覆盖、也不会把已有的那篇打开。
 * 内容留空——模板正文由人自己写，工具只保证"文件在这个模块下面，且父文档的索引里带上它"。
 */
export async function createModuleDoc({ nodes, nodeId }) {
  const tree = treeOf(nodes ?? [])
  const target = String(nodeId ?? '')
  if (!tree.has(target)) throw Object.assign(new Error(`没有这个模块：${target || '(空)'}`), { status: 400 })

  const created = []
  const updated = []

  /*
   * 固定的那一个文件名：存在就报 409，不再加 `-2` 造第二篇同名的文档。
   * 一个模块一篇，"新建"失败比"悄悄多出一篇"好——后者只会让"该打开哪个"变成难题。
   */
  const { dir, stem } = locationOf(tree, target)
  const abs = path.join(dir, `${stem}.md`)
  const exists = await fs
    .access(abs)
    .then(() => true)
    .catch(() => false)
  if (exists) {
    throw Object.assign(new Error(`这个模块已有同名文档：${path.basename(abs)}`), { status: 409 })
  }

  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(abs, '', 'utf8')
  created.push(abs)
  const refreshedSelf = await refreshIndex(tree, target)
  if (refreshedSelf) updated.push(refreshedSelf)

  // 祖先：缺文档就补一个空文件（它只有索引段），再把索引刷新一遍——这就是"父模块继承子图文档"
  let cursor = tree.get(target)
  const guard = new Set([target])
  while (cursor?.parent && tree.has(cursor.parent) && !guard.has(cursor.parent)) {
    const parentId = cursor.parent
    guard.add(parentId)
    if ((await docsOf(tree, parentId)).length === 0) {
      const { dir, stem } = locationOf(tree, parentId)
      await fs.mkdir(dir, { recursive: true })
      const parentAbs = path.join(dir, `${stem}.md`)
      await fs.writeFile(parentAbs, '', 'utf8')
      created.push(parentAbs)
    }
    const refreshed = await refreshIndex(tree, parentId)
    if (refreshed) updated.push(refreshed)
    cursor = tree.get(parentId)
  }

  return {
    root: path.relative(MD_DIR, CHAIN_DOCS_ROOT).split(path.sep).join('/'),
    docId: path.relative(MD_DIR, abs).split(path.sep).join('/'),
    created: created.map((file) => path.relative(MD_DIR, file).split(path.sep).join('/')),
    updated: updated.map((file) => path.relative(MD_DIR, file).split(path.sep).join('/')),
  }
}

/**
 * 删除一篇模块文档。
 *
 * 不是 `unlink`：挪到 `docs/.trash/`（notes 之外，所以不会再出现在文档列表里）。
 * 误删一篇写了几天的笔记，是这个功能最不该造成的事故。
 */
export async function deleteModuleDoc({ docId }) {
  const id = String(docId ?? '')
  const abs = resolveDocId(id)
  if (!abs) throw Object.assign(new Error(`文档路径不合法：${id}`), { status: 400 })
  const exists = await fs
    .access(abs)
    .then(() => true)
    .catch(() => false)
  if (!exists) throw Object.assign(new Error(`未找到文档：${id}`), { status: 404 })

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dest = path.join(TRASH_ROOT, `${stamp}-${path.basename(abs)}`)
  await fs.mkdir(TRASH_ROOT, { recursive: true })
  await fs.rename(abs, dest)
  return { moved: path.relative(MD_DIR, dest).split(path.sep).join('/') }
}

export { withIndex as __withIndexForTest, treeOf as __treeOfForTest }
