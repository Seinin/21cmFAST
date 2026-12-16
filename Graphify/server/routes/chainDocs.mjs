/**
 * 模块文档的读写口（`docs/notes/physics-chain/modules/`）。
 *
 * 传进来的是一棵**模块树**（`{id,label,parent}`），不是整张图：
 * 服务端只按 `parent` 认父子，其余字段一概不关心。图在前端合并（含手动修改层），
 * 所以这里不需要也不应该再读一遍生成物——两处各算一份树，迟早对不上。
 */
import { Router } from 'express'
import { invalidateMdCache } from '../lib/mdIndex.mjs'
import { createModuleDoc, deleteModuleDoc, listModuleDocs, renameModuleDocs } from '../lib/chainDocs.mjs'
import { tokenOk } from '../lib/collab.mjs'

export const chainDocsRouter = Router()

/*
 * **写口令**：与 `/api/chain-edits` 同一把钥匙（`GRAPHIFY_EDIT_TOKEN`）。
 * 以前只有那一个路由校验，这个口是裸的——公开部署等于谁都能建文档、改名、删文档。
 * 读（GET）仍然放开：页面打开就要能看图。
 */
chainDocsRouter.use((req, res, next) => {
  if (req.method === 'GET') return next()
  if (!tokenOk(req.headers['x-edit-token'])) {
    return res.status(401).json({ error: '写入口令不对，改动没有保存' })
  }
  return next()
})

const requireTree = (body) => {
  if (!Array.isArray(body?.nodes) || body.nodes.length === 0) {
    throw Object.assign(new Error('nodes 必须是模块表：[{ id, label, parent }]'), { status: 400 })
  }
  if (!body.nodeId) {
    throw Object.assign(new Error('缺少 nodeId：说的是哪一个模块'), { status: 400 })
  }
}

/** POST /api/chain-docs/lookup —— 这个模块现在有哪些文档（只查，不建） */
chainDocsRouter.post('/lookup', (req, res, next) => {
  const body = req.body ?? {}
  try {
    requireTree(body)
  } catch (error) {
    next(error)
    return
  }
  listModuleDocs({ nodes: body.nodes, nodeId: body.nodeId })
    .then((result) => res.json(result))
    .catch(next)
})

/**
 * POST /api/chain-docs —— 新建一篇。
 *
 * **永远新建**：同名已存在就 `-2`、`-3`，不覆盖、也不返回已有的那篇。
 * 新建出来是空文件；要打开已有文档请走 lookup 拿路径，别靠"再点一次新建"。
 */
chainDocsRouter.post('/', (req, res, next) => {
  const body = req.body ?? {}
  try {
    requireTree(body)
  } catch (error) {
    next(error)
    return
  }
  createModuleDoc({ nodes: body.nodes, nodeId: body.nodeId })
    .then((result) => {
      invalidateMdCache()
      res.status(201).json(result)
    })
    .catch(next)
})

/** DELETE /api/chain-docs —— 删除一篇（挪进 docs/.trash，可恢复） */
chainDocsRouter.delete('/', (req, res, next) => {
  const docId = req.body?.docId ?? req.query.docId
  if (!docId) {
    next(Object.assign(new Error('缺少 docId：删哪一篇'), { status: 400 }))
    return
  }
  deleteModuleDoc({ docId })
    .then((result) => {
      invalidateMdCache()
      res.json(result)
    })
    .catch(next)
})

/**
 * POST /api/chain-docs/rename —— 模块改名时，把它的文档一起改名。
 *
 * `nodes` 传改名后的树，`fromLabel` 给旧名字。返回实际搬了哪些路径，
 * 便于界面在失败时说得清"哪一步没成"。
 */
chainDocsRouter.post('/rename', (req, res, next) => {
  const body = req.body ?? {}
  try {
    requireTree(body)
  } catch (error) {
    next(error)
    return
  }
  if (!String(body.fromLabel ?? '').trim()) {
    next(Object.assign(new Error('缺少原模块名 fromLabel'), { status: 400 }))
    return
  }
  renameModuleDocs({ nodes: body.nodes, nodeId: body.nodeId, fromLabel: body.fromLabel })
    .then((result) => {
      invalidateMdCache()
      res.json(result)
    })
    .catch(next)
})
