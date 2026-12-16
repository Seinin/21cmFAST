import { Router } from 'express'
import { listDocs, readDoc, invalidateMdCache } from '../lib/mdIndex.mjs'
import { createDoc, writeDoc } from '../lib/mdDocs.mjs'
import { MD_DIR } from '../lib/paths.mjs'

export const mdRouter = Router()

/** GET /api/md —— notes 数据库列表（含标题大纲与统计） */
mdRouter.get('/', (req, res, next) => {
  const force = req.query.force === '1' || req.query.force === 'true'
  listDocs({ force })
    .then((docs) =>
      res.json({
        mdDir: MD_DIR,
        count: docs.length,
        totalChars: docs.reduce((sum, doc) => sum + doc.chars, 0),
        fetchedAt: new Date().toISOString(),
        docs,
      }),
    )
    .catch(next)
})

/** GET /api/md/content?docId=xxx —— 读取文档原文与大纲 */
mdRouter.get('/content', (req, res, next) => {
  const docId = req.query.docId
  if (!docId) {
    res.status(400).json({ error: '缺少 docId 参数' })
    return
  }
  readDoc(String(docId))
    .then((doc) => res.json({ doc }))
    .catch(next)
})

/** POST /api/md/refresh —— 强制重新扫描 notes 目录 */
mdRouter.post('/refresh', (_req, res, next) => {
  invalidateMdCache()
  listDocs({ force: true })
    .then((docs) => res.json({ docs, count: docs.length, refreshedAt: new Date().toISOString() }))
    .catch(next)
})

/**
 * POST /api/md —— 新建一篇文档。
 *
 * 落点是 `docs/notes/`（或 `GRAPHIFY_MD_DIR`）下的 markdown 文件，正文给骨架：
 * 标题 + 一句话说明 + 正文小节，省得每次从空白开始。
 *
 * 重名默认**不覆盖**：自动改成 `xxx-2.md` 并在回执里说明（`renamed: true`）。
 * 要覆盖已有文件必须显式 `overwrite: true`——静默覆盖一篇写了几天的笔记，
 * 是这类接口能犯的最大的错。
 */
mdRouter.post('/', (req, res, next) => {
  const body = req.body ?? {}
  if (!body.title && !body.docId) {
    next(Object.assign(new Error('title 与 docId 至少给一个：文档不能没有名字'), { status: 400 }))
    return
  }
  createDoc({
    title: body.title,
    folder: body.folder,
    docId: body.docId,
    body: body.body,
    overwrite: body.overwrite === true,
  })
    .then((created) => res.status(201).json(created))
    .catch(next)
})

/**
 * PUT /api/md/content —— 整篇覆写已有文档。
 *
 * 与 POST 分开：POST 只负责"造一篇新的"，覆写必须指名道姓，避免一个手滑的 POST
 * 把同名旧文覆盖掉。旧内容留在同目录的 `.bak`。
 */
mdRouter.put('/content', (req, res, next) => {
  writeDoc(req.body ?? {})
    .then((saved) => res.json(saved))
    .catch(next)
})
