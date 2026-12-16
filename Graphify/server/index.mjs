import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import { createServer as createHttpServer } from 'node:http'
import express from 'express'
import { mdRouter } from './routes/md.mjs'
import { graphRouter } from './routes/graph.mjs'
import { codeRouter } from './routes/code.mjs'
import { chainLayoutRouter } from './routes/chainLayout.mjs'
import { chainEditsRouter } from './routes/chainEdits.mjs'
import { chainRefsRouter } from './routes/chainRefs.mjs'
import { chainDocsRouter } from './routes/chainDocs.mjs'
import { attachCollab, readEdits } from './lib/collab.mjs'
import { CODE_DIR, DATA_DIR, DIST_DIR, JSON_BODY_LIMIT, MD_DIR, ROOT_DIR, CHAIN_EDITS_FILE, SEED_DIR } from './lib/paths.mjs'

const HOST = process.env.HOST || '0.0.0.0'
const PORT = Number(process.env.PORT || 5178)
const IS_PROD = process.env.NODE_ENV === 'production'

/** 统一错误出口：把校验错误转成 400，其余按状态码兜底 */
function errorHandler(err, _req, res, _next) {
  const status = Number(err?.status) || (err?.name === 'ValidationError' ? 400 : 500)
  if (status >= 500) console.error('[graphify] 请求处理失败：', err)
  res.status(status).json({
    error: err?.message || '服务器内部错误',
    issues: Array.isArray(err?.issues) && err.issues.length ? err.issues : undefined,
  })
}

/**
 * **空盘补种**：云上的持久盘第一次挂上来是空的，仓库里的 `data/` 又被 .gitignore 挡在版本库外。
 *
 * 规则只有一条：**目标文件不存在才拷**。盘里有东西（哪怕只有一版旧图）就一个字节都不动，
 * 否则每次部署都会把用户改过的图推回仓库里那个种子版本。
 */
function seedDataIfEmpty() {
  try {
    fsSync.mkdirSync(DATA_DIR, { recursive: true })
    for (const name of ['chain-edits.json', 'chain-layout.json']) {
      const target = path.join(DATA_DIR, name)
      const source = path.join(SEED_DIR, name)
      if (fsSync.existsSync(target) || !fsSync.existsSync(source)) continue
      fsSync.copyFileSync(source, target)
      console.log(`  ▸ 空盘初始化：已从 seed/ 恢复 ${name}`)
    }
  } catch (error) {
    console.warn('[graphify] 种子恢复失败（继续启动）：', error?.message)
  }
}

/**
 * **落盘快照 vs 内存文档**：启动时比一次，不一致就报一声。
 *
 * 页面读的是内存里的 Y.Doc，磁盘那份只是快照。两者不一致时，直接改文件的人
 * （包括我）会以为"已经改了"，而页面纹丝不动——这条日志就是留给那种时刻的证据。
 */
function reportSnapshotDrift() {
  let disk = null
  try {
    disk = JSON.parse(fsSync.readFileSync(CHAIN_EDITS_FILE, 'utf8'))
  } catch {
    return
  }
  const live = readEdits() ?? {}
  const added = (doc) => (doc?.addedNodes ?? []).length
  const removed = (doc) => (doc?.removedNodes ?? []).length
  const same =
    added(disk) === added(live) &&
    removed(disk) === removed(live) &&
    String(disk?.updatedAt ?? '') === String(live?.updatedAt ?? '')
  console.log(
    same
      ? '  ▸ 覆盖层快照与内存一致'
      : `  ▸ 覆盖层漂移：磁盘 ${added(disk)} 新增 / ${removed(disk)} 删除（${disk?.updatedAt ?? '无版本'}）` +
          ` ↔ 内存 ${added(live)} 新增 / ${removed(live)} 删除（${live?.updatedAt ?? '无版本'}）` +
          ' —— 以内存为准；改文件不会生效，请走 /api/chain-edits',
  )
}

/** 组装 Express 应用：API 优先，随后交给 Vite 中间件或静态产物 */
export async function createApp() {
  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: JSON_BODY_LIMIT }))

  /*
   * 写操作日志：只记 POST/PUT/PATCH/DELETE。
   *
   * 用来回答一个具体问题——"我改的东西为什么会退回去"。
   * 只有看到请求真的到达、返回码是多少，才能分清是"没写进来"还是"写进来又被覆盖"。
   * 读请求不记，避免刷屏。
   */
  app.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') {
      next()
      return
    }
    const startedAt = Date.now()
    res.on('finish', () => {
      console.log(
        `[write] ${req.method} ${req.originalUrl} → ${res.statusCode} (${Date.now() - startedAt}ms)`,
      )
    })
    next()
  })

  /**
   * **容器探针**：不读磁盘、不碰图数据库，进程活着就回 200。
   * 与 `/api/health` 分开：那个要报目录与运行模式，适合人看；这个只给负载均衡/编排用。
   */
  app.get('/healthz', (_req, res) => {
    res.type('txt').send('ok')
  })

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      mode: IS_PROD ? 'production' : 'development',
      root: ROOT_DIR,
      mdDir: MD_DIR,
      codeDir: CODE_DIR,
      uptime: Math.round(process.uptime()),
    })
  })

  app.use('/api/md', mdRouter)
  app.use('/api/code', codeRouter)
  app.use('/api/graph', graphRouter)
  // 物理链页的手动摆放（`data/chain-layout.json`）：与画布那张图分开的一条通路
  app.use('/api/chain-layout', chainLayoutRouter)
  // 物理链页的手动修改层（`data/chain-edits.json`）：真源与生成物都不动
  app.use('/api/chain-edits', chainEditsRouter)
  app.use('/api/chain-refs', chainRefsRouter)
  // 模块文档（每个模块一篇，落在 docs/notes/physics-chain/modules/）
  app.use('/api/chain-docs', chainDocsRouter)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: '接口不存在' })
  })

  if (IS_PROD) {
    app.use(express.static(DIST_DIR, { index: false }))
    app.use((req, res, next) => {
      if (req.method !== 'GET') {
        next()
        return
      }
      /*
       * 带扩展名的请求一律当静态资源：没命中就是 404，不能吐首页。
       *
       * 构建产物带内容哈希，每次重新部署都会换名字。此前这里不分青红皂白把
       * 任何 GET 都回成 index.html，于是旧页面（重新部署前打开、尚未刷新的标签页）
       * 来要旧哈希的 `/assets/*.js`，拿到的是 `200` + 一页 HTML；浏览器把这页
       * HTML 当脚本执行，报 `SyntaxError: Unexpected token '<'`。症状是白屏，
       * 或者**只有按需加载的那部分打不开**（文档阅读器正是按需加载的 `markdown-*.js`），
       * 而已经加载过的主界面看着一切正常——很难和「服务挂了」区分开。
       */
      if (path.extname(req.path)) {
        res.status(404).type('txt').send('Not Found')
        return
      }
      res.sendFile(path.join(DIST_DIR, 'index.html'))
    })
  } else {
    const { createServer } = await import('vite')
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    })
    app.use(vite.middlewares)
  }

  app.use(errorHandler)
  return app
}

/**
 * **同一份数据目录只允许一个写者。**
 *
 * 每个进程持有一份独立的 Y.Doc 内存副本：两个实例同时开着时，各自从磁盘 seed 一次，
 * 之后谁写盘谁的副本就是"真相"——A 删掉的关系，会被 B 那份旧副本整份写回来。
 * 表现就是"删了一条关系，一移动模块它又回来了"。
 *
 * 锁文件记 pid，进程退出时删掉；pid 还活着就拒绝启动。
 * 确实要并行开（比如临时对比两份数据）时设 `GRAPHIFY_ALLOW_MULTI=1`。
 */
const LOCK_FILE = path.join(DATA_DIR, '.server.lock')

function processAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

function takeDataLock() {
  try {
    const holder = Number(fsSync.readFileSync(LOCK_FILE, 'utf8').trim())
    if (holder && holder !== process.pid && processAlive(holder)) {
      console.error('')
      console.error(`  ✗ 数据目录已被另一个实例占用（pid ${holder}）：${DATA_DIR}`)
      console.error('    两个实例各有独立的内存副本，写盘会互相覆盖（删掉的关系被写回来）。')
      console.error('    先停掉那个实例；确需多开时设 GRAPHIFY_ALLOW_MULTI=1（不建议）。')
      console.error('')
      if (!process.env.GRAPHIFY_ALLOW_MULTI) process.exit(1)
    }
  } catch {
    /* 没有锁文件：正常情况 */
  }
  try {
    fsSync.mkdirSync(DATA_DIR, { recursive: true })
    fsSync.writeFileSync(LOCK_FILE, String(process.pid), 'utf8')
  } catch {
    /* 只读目录：锁写不进去也不该阻断启动 */
  }
}

function releaseDataLock() {
  try {
    const holder = Number(fsSync.readFileSync(LOCK_FILE, 'utf8').trim())
    if (holder === process.pid) fsSync.unlinkSync(LOCK_FILE)
  } catch {
    /* 已经没了 */
  }
}

async function bootstrap() {
  await fs.mkdir(MD_DIR, { recursive: true })
  takeDataLock()
  /*
   * 退出时把锁删掉。
   *
   * **必须显式 exit**：Node 里一旦注册了 SIGTERM 监听器，默认的退出行为就没了——
   * 只删锁不退出，进程会继续活着但不持有锁，下一个实例于是能起来，
   * 两个实例各有一份内存副本，互相覆盖。这正是"编辑的东西全丢了"的成因之一。
   */
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      releaseDataLock()
      process.exit(0)
    })
  }
  process.on('exit', releaseDataLock)

  /*
   * 兜底：锁被别人接管了就自杀。
   *
   * 覆盖"用了不同端口所以 EADDRINUSE 拦不住"的情况——同一份数据目录只能有一个写者。
   */
  setInterval(() => {
    try {
      const holder = Number(fsSync.readFileSync(LOCK_FILE, 'utf8').trim())
      if (holder && holder !== process.pid) {
        console.error(`  ✗ 数据目录的锁已被 pid ${holder} 接管，本实例退出`)
        process.exit(1)
      }
    } catch {
      /* 锁文件没了：不影响继续跑 */
    }
  }, 15000).unref()
  const app = await createApp()
  /*
   * 用 http 服务器自己 listen：协作层要接管 upgrade 事件（/collab/chain-edits）。
   * 直接用 `app.listen` 拿不到那个 socket，WebSocket 会连不上。
   */
  seedDataIfEmpty()
  const server = createHttpServer(app)
  attachCollab(server)
  reportSnapshotDrift()
  server.listen(PORT, HOST, () => {
    const shown = HOST === '0.0.0.0' ? 'localhost' : HOST
    console.log('')
    console.log('  Graphify · 知识图谱工作台')
    console.log(`  ▸ 服务已启动：http://${shown}:${PORT}`)
    console.log(`  ▸ 运行模式：${IS_PROD ? '生产（静态产物）' : '开发（Vite 中间件 + 热更新）'}`)
    console.log(`  ▸ notes 数据库：${MD_DIR}`)
    console.log(`  ▸ 源码索引根目录：${CODE_DIR}`)
    if (process.env.GRAPHIFY_EDIT_TOKEN) {
      console.log('  ▸ 写入需要口令：GRAPHIFY_EDIT_TOKEN 已设置')
    } else {
      console.log('  ▸ 写入未设口令：任何人打开页面都能改（本地开发默认）')
    }
    console.log(`  ▸ WSL 用户：若浏览器打不开，请改用 HOST=0.0.0.0 npm run dev 后重试`)
    console.log('')
  })
}

process.on('unhandledRejection', (reason) => {
  console.error('[graphify] 未处理的 Promise 拒绝：', reason)
})

bootstrap().catch((err) => {
  console.error('[graphify] 启动失败：', err)
  process.exitCode = 1
})
