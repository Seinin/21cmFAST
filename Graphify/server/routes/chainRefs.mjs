/**
 * **模块挂哪些代码段** 的写入接口（`data/chain-edits.json` 里每个节点的 `refs`）。
 *
 * 为什么单独一组：`chain-edits` 的通用补丁接口一次只改一个节点的一个字段，
 * 而"给二十个模块重挂代码"是反复做的一件事——这里给它一个**整份替换**的口子，
 * 命令行一条 curl 就能改完，不必点二十次面板。
 *
 * 一行代码段有两种写法，随便用哪种：
 *   · 简写字符串：`"src/py21cmfast/src/PerturbedField.c:24-135"`、`"…:24"`、`"…"`
 *   · 对象：`{ "file": "…", "line": 24, "endLine": 135, "label": "make_density_grid" }`
 *
 * 端点：
 *   GET    /api/chain-refs                     全部模块当前的挂载概览
 *   GET    /api/chain-refs/candidates?file=…   某个文件里可挂的函数区间（挑段用）
 *   GET    /api/chain-refs/:node               某个模块当前挂的段（补丁优先，回 source）
 *   PUT    /api/chain-refs/:node               整份替换：{ refs } 或 { segments }
 *   DELETE /api/chain-refs/:node               撤销补丁里的 refs（回落到生成物）
 *   PUT    /api/chain-refs                     批量：{ items: [{ node, refs|segments }] }
 *
 * 落盘只写 `data/chain-edits.json`：生成物与真源都不动，删掉这个文件即还原。
 */
import fs from 'node:fs'
import path from 'node:path'
import { Router } from 'express'
import { readChainEdits, updateChainEdits } from '../lib/chainEdits.mjs'
import { resolveCodePath } from '../lib/codeIndex.mjs'
import { ROOT_DIR } from '../lib/paths.mjs'
import { tokenOk } from '../lib/collab.mjs'

export const chainRefsRouter = Router()

/* 写口令：与 `/api/chain-edits` 同一把钥匙；读（GET）放开，页面打开就要能看图 */
chainRefsRouter.use((req, res, next) => {
  if (req.method === 'GET') return next()
  if (!tokenOk(req.headers['x-edit-token'])) {
    return res.status(401).json({ error: '写入口令不对，改动没有保存' })
  }
  return next()
})

const GENERATED = path.join(ROOT_DIR, 'src', 'generated', 'physics-chain.json')
const fail = (status, message) => Object.assign(new Error(message), { status })
const text = (value, max) => String(value ?? '').trim().slice(0, max)

/** 生成物里的三个节点池：表面（框/段/框外盒）、子图成员、根图 */
let generatedCache = null
function generatedPools() {
  if (generatedCache) return generatedCache
  try {
    const artifact = JSON.parse(fs.readFileSync(GENERATED, 'utf8'))
    const fields = artifact?.graph?.fields ?? {}
    generatedCache = [
      ...(fields.subgraph ?? []),
      ...(fields.nodes ?? []),
      ...(artifact?.graph?.nodes ?? []),
      ...(artifact?.graph?.blocks?.items ?? []),
    ]
  } catch {
    generatedCache = []
  }
  return generatedCache
}

function generatedRefs(nodeId) {
  const node = generatedPools().find((item) => String(item.id) === nodeId)
  return Array.isArray(node?.refs) ? node.refs : []
}

/* ---------------- 归一化与校验 ---------------- */

/**
 * 把"简写字符串 / 对象"统一成 refs 的形状，并**当场校验**：
 * 文件必须在代码根目录里、行号是正整数、区间不越界。
 *
 * 校验放在写入前：挂一段不存在的行区间，读的时候只会得到"这个参数不在模块代码里"，
 * 那种错误要在写入这一步就拦住。
 */
function normalizeRefs(input, nodeId) {
  const list = Array.isArray(input) ? input : []
  const refs = []
  const seen = new Set()

  for (const raw of list) {
    let file = ''
    let line = null
    let endLine = null
    let label = ''
    let coreLine = null
    let coreEndLine = null

    if (typeof raw === 'string') {
      const match = /^(.*?)(?::(\d+)(?:-(\d+))?)?$/.exec(raw.trim())
      if (!match) throw fail(400, `看不懂的代码段写法：${raw}`)
      file = text(match[1], 300)
      line = match[2] ? Number(match[2]) : null
      endLine = match[3] ? Number(match[3]) : null
    } else if (raw && typeof raw === 'object') {
      file = text(raw.file, 300)
      line = raw.line === null || raw.line === undefined || raw.line === '' ? null : Math.trunc(Number(raw.line))
      endLine =
        raw.endLine === null || raw.endLine === undefined || raw.endLine === '' ? null : Math.trunc(Number(raw.endLine))
      label = text(raw.label, 160)
      coreLine = raw.coreLine === null || raw.coreLine === undefined ? null : Math.trunc(Number(raw.coreLine))
      coreEndLine =
        raw.coreEndLine === null || raw.coreEndLine === undefined ? null : Math.trunc(Number(raw.coreEndLine))
    } else {
      throw fail(400, '每条引用必须是字符串或对象')
    }

    if (!file) throw fail(400, '每条引用都要有 file')
    if (line !== null && (!Number.isFinite(line) || line <= 0)) throw fail(400, `行号必须是正整数：${file}`)
    if (endLine !== null && (!Number.isFinite(endLine) || endLine <= 0)) throw fail(400, `行号必须是正整数：${file}`)
    if (line !== null && endLine !== null && endLine < line) throw fail(400, `区间起点大于终点：${file}:${line}-${endLine}`)

    const abs = resolveCodePath(file)
    if (!abs) throw fail(400, `文件不在代码根目录里：${file}`)

    let totalLines = 0
    try {
      totalLines = fs.readFileSync(abs, 'utf8').split(/\r?\n/).length
    } catch {
      throw fail(400, `读不到这个文件：${file}`)
    }
    if (line !== null && line > totalLines) throw fail(400, `${file} 只有 ${totalLines} 行，${line} 越界`)
    if (endLine !== null && endLine > totalLines) throw fail(400, `${file} 只有 ${totalLines} 行，${endLine} 越界`)

    const start = line
    const stop = endLine ?? line
    const base = file.split('/').pop() ?? file
    const auto = start === null ? `${base}（整个文件）` : `${base}:${start}-${stop}`
    const key = `${file}:${start}:${stop}`
    if (seen.has(key)) continue
    seen.add(key)

    refs.push({
      docId: '',
      anchor: '',
      label: label || auto,
      file,
      line: start,
      endLine: stop,
      coreLine,
      coreEndLine,
    })
  }

  if (refs.length > 48) throw fail(400, `一个模块最多挂 48 段，这次给了 ${refs.length} 段`)
  void nodeId
  return refs
}

/** 关键字里能塞两样东西：`refs` 原样数组，或 `segments` 简写数组 */
function refsFromBody(body, nodeId) {
  if (!body || typeof body !== 'object') throw fail(400, '请求体必须是一个对象')
  const input = body.segments ?? body.refs
  if (!Array.isArray(input)) throw fail(400, '要么给 segments（字符串数组），要么给 refs（对象数组）')
  return normalizeRefs(input, nodeId)
}

/* ---------------- 候选代码段 ---------------- */

/** C 函数：签名行起做花括号配对。够用即可，不追求覆盖所有写法 */
function cFunctions(lines) {
  const out = []
  for (let i = 0; i < lines.length; i += 1) {
    const decl =
      /^(?:static\s+|inline\s+|extern\s+)*(?:void|int|double|float|bool|char|unsigned|long|short|size_t|struct\s+\w+|\w+_t)\s*\**\s*(\w+)\s*\(/.exec(
        lines[i],
      )
    if (!decl || /;\s*$/.test(lines[i].trim())) continue
    let depth = 0
    let started = false
    let j = i
    for (; j < lines.length; j += 1) {
      depth += (lines[j].match(/\{/g) ?? []).length - (lines[j].match(/\}/g) ?? []).length
      if (lines[j].includes('{')) started = true
      if (started && depth <= 0) break
    }
    if (started) out.push({ name: decl[1], line: i + 1, endLine: Math.min(j + 1, lines.length) })
  }
  return out
}

/** Python 函数：缩进定界 */
function pyFunctions(lines) {
  const out = []
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(\s*)(?:async\s+)?def\s+(\w+)\s*\(/.exec(lines[i])
    if (!match) continue
    const indent = match[1].length
    let j = i + 1
    for (; j < lines.length; j += 1) {
      const cur = lines[j]
      if (!cur.trim()) continue
      if (cur.length - cur.trimStart().length <= indent && !cur.trimStart().startsWith(('#', ')', ']', '}'))) break
    }
    out.push({ name: match[2], line: i + 1, endLine: j })
  }
  return out
}

/** GET /api/chain-refs/candidates?file=… —— 这个文件里可以挂的函数区间 */
chainRefsRouter.get('/candidates', (req, res, next) => {
  const file = String(req.query.file ?? '').trim()
  if (!file) {
    res.status(400).json({ error: '缺少 file 参数' })
    return
  }
  try {
    const abs = resolveCodePath(file)
    if (!abs) throw fail(400, `文件不在代码根目录里：${file}`)
    const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/)
    const fns = abs.endsWith('.py') ? pyFunctions(lines) : cFunctions(lines)
    res.json({
      file,
      totalLines: lines.length,
      candidates: fns.map((fn) => ({
        label: `${file.split('/').pop()}:${fn.line}-${fn.endLine} ${fn.name}`,
        name: fn.name,
        segment: `${file}:${fn.line}-${fn.endLine}`,
        line: fn.line,
        endLine: fn.endLine,
      })),
    })
  } catch (error) {
    next(error)
  }
})

/* ---------------- 单个模块 ---------------- */

/** GET /api/chain-refs —— 全部模块的挂载概览（谁挂了、挂了几段、来自补丁还是生成物） */
chainRefsRouter.get('/', (_req, res, next) => {
  readChainEdits()
    .then((edits) => {
      const rows = []
      const ids = new Set([
        ...generatedPools().map((item) => String(item.id)),
        ...Object.keys(edits.nodes ?? {}),
      ])
      for (const id of ids) {
        const patched = edits.nodes?.[id]?.refs
        const refs = Array.isArray(patched) ? patched : generatedRefs(id)
        if (!refs.length) continue
        rows.push({
          node: id,
          source: Array.isArray(patched) ? 'patch' : 'generated',
          count: refs.length,
          refs: refs.map((ref) => ({
            file: ref.file,
            line: ref.line ?? null,
            endLine: ref.endLine ?? null,
            label: ref.label ?? '',
          })),
        })
      }
      rows.sort((a, b) => a.node.localeCompare(b.node, 'en'))
      res.json({ total: rows.length, modules: rows })
    })
    .catch(next)
})

/** GET /api/chain-refs/:node —— 这个模块现在挂的段（含来源） */
chainRefsRouter.get('/:node', (req, res, next) => {
  const nodeId = String(req.params.node)
  readChainEdits()
    .then((edits) => {
      const patched = edits.nodes?.[nodeId]?.refs
      const refs = Array.isArray(patched) ? patched : generatedRefs(nodeId)
      res.json({
        node: nodeId,
        source: Array.isArray(patched) ? 'patch' : refs.length ? 'generated' : 'none',
        refs,
      })
    })
    .catch(next)
})

/** PUT /api/chain-refs/:node —— 整份替换（`segments` 简写或 `refs` 对象数组都收） */
chainRefsRouter.put('/:node', (req, res, next) => {
  const nodeId = String(req.params.node)
  let refs
  try {
    refs = refsFromBody(req.body, nodeId)
  } catch (error) {
    next(error)
    return
  }
  updateChainEdits((doc) => ({
    ...doc,
    nodes: { ...doc.nodes, [nodeId]: { ...(doc.nodes?.[nodeId] ?? {}), refs } },
  }))
    .then((edits) => res.json({ node: nodeId, source: 'patch', refs, edits }))
    .catch(next)
})

/** DELETE /api/chain-refs/:node —— 撤掉补丁里的 refs，回落到生成物 */
chainRefsRouter.delete('/:node', (req, res, next) => {
  const nodeId = String(req.params.node)
  updateChainEdits((doc) => {
    const patch = { ...(doc.nodes?.[nodeId] ?? {}) }
    delete patch.refs
    const nodes = { ...doc.nodes }
    if (Object.keys(patch).length) nodes[nodeId] = patch
    else delete nodes[nodeId]
    return { ...doc, nodes }
  })
    .then((edits) => res.json({ node: nodeId, source: 'generated', refs: generatedRefs(nodeId), edits }))
    .catch(next)
})

/** PUT /api/chain-refs —— 批量：一次写多个模块（命令行配十几只框时用这个） */
chainRefsRouter.put('/', (req, res, next) => {
  const items = req.body?.items
  if (!Array.isArray(items) || !items.length) {
    next(fail(400, 'items 必须是数组，且至少一项'))
    return
  }
  let prepared
  try {
    prepared = items.map((item) => {
      const nodeId = String(item?.node ?? '')
      if (!nodeId) throw fail(400, '每一项都要有 node')
      return { node: nodeId, refs: refsFromBody(item, nodeId) }
    })
  } catch (error) {
    next(error)
    return
  }
  updateChainEdits((doc) => {
    const nodes = { ...doc.nodes }
    for (const { node, refs } of prepared) nodes[node] = { ...(nodes[node] ?? {}), refs }
    return { ...doc, nodes }
  })
    .then((edits) =>
      res.json({
        updated: prepared.length,
        modules: prepared.map((item) => ({ node: item.node, count: item.refs.length })),
        edits,
      }),
    )
    .catch(next)
})
