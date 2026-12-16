/**
 * 物理链页手动摆放的读写口（`data/chain-layout.json`）。
 *
 * 只碰这一个文件：不写画布的工作文件、不碰生成物——这是这一页唯一的写通道。
 * **按下保存时会往 `data/history/` 留一份链快照**（补丁 + 版面），这样"我保存的那个时刻"
 * 能在版本历史里找回来；快照与逐次改动共用同一套轮转（见 `chainEdits.snapshotChainSave`）。
 */
import { Router } from 'express'
import { readChainEdits, snapshotChainSave, writeChainPositions } from '../lib/chainEdits.mjs'
import { tokenOk } from '../lib/collab.mjs'

export const chainLayoutRouter = Router()

/* 写口令：与 `/api/chain-edits` 同一把钥匙；读（GET）放开，页面打开就要能看图 */
chainLayoutRouter.use((req, res, next) => {
  if (req.method === 'GET') return next()
  if (!tokenOk(req.headers['x-edit-token'])) {
    return res.status(401).json({ error: '写入口令不对，改动没有保存' })
  }
  return next()
})

/**
 * GET /api/chain-layout —— **兼容口，已废弃**。
 *
 * 坐标现在住在 `chain-edits.json` 的 `positions` 里（与节点同一份补丁、同一套历史）。
 * 这条路由保留只为不打断还开着旧页面的浏览器；返回的结构与以前一致。
 * 新代码请用 `GET /api/chain-edits` 里的 `edits.positions`。
 */
chainLayoutRouter.get('/', (_req, res, next) => {
  readChainEdits()
    .then((edits) =>
      res.json({
        layout: { graph: 'physics-chain', updatedAt: edits.updatedAt, positions: edits.positions ?? {} },
      }),
    )
    .catch(next)
})

/**
 * PUT /api/chain-layout —— 写手摆坐标。
 *
 * 默认 `mode: 'merge'`：把交上来的几个 id 叠到盘上最新的一份里，别处的落点原样保留。
 * `mode: 'replace'` 是整份替换，只给"恢复默认摆放"用（交空对象 = 清掉覆盖层）。
 * 结构不对直接 400：保存失败要说清是哪一步错了，不能静默当成"保存成功"。
 */
chainLayoutRouter.put('/', (req, res, next) => {
  const positions = req.body?.positions
  const mode = req.body?.mode ?? 'merge'
  if (!positions || typeof positions !== 'object' || Array.isArray(positions)) {
    next(Object.assign(new Error('positions 必须是一个对象：{ 节点 id: { x, y } }'), { status: 400 }))
    return
  }
  if (mode !== 'merge' && mode !== 'replace') {
    next(Object.assign(new Error(`mode 只能是 merge 或 replace，收到 ${String(mode)}`), { status: 400 }))
    return
  }
  /* 写进补丁的 positions：与节点改动同一个串行队列、同一份历史快照 */
  writeChainPositions(positions, { mode })
    .then((edits) => {
      const layout = { graph: 'physics-chain', updatedAt: edits.updatedAt, positions: edits.positions ?? {} }
      res.json({ layout, updated: Object.keys(positions).length, skipped: 0 })
    })
    .catch(next)
})
