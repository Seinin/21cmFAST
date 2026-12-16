/**
 * 文档的**写入**面：新建与整篇覆写（`docs/notes/**` 下的 markdown）。
 *
 * 读那一侧在 `mdIndex.mjs`（带缓存与大纲解析），这一侧只碰文件：
 *   · 路径一律经 `resolveDocId` 校验，越出 notes 目录直接 400；
 *   · 新建默认**不覆盖**已有文件（重名自动加 -2、-3），要覆盖得显式给 `overwrite`；
 *   · 写完 `invalidateMdCache()`，否则列表还是旧的那一份。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { MD_DIR, MD_EXTENSIONS } from './paths.mjs'
import { invalidateMdCache, resolveDocId, slugify, toDocId } from './mdIndex.mjs'

const fail = (status, message) => Object.assign(new Error(message), { status })
const text = (value, max) => String(value ?? '').trim().slice(0, max)

/** 目录清洗：只允许相对路径，逐段去掉空段与 `..`（`resolveDocId` 还会再兜一次） */
function cleanFolder(folder) {
  return String(folder ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .join('/')
}

/** 文件名：优先用给的 docId，否则由标题 slug 出来；统一补 `.md` */
function baseNameOf(input) {
  const raw = text(input.docId, 160)
  if (raw) {
    const ext = path.extname(raw).toLowerCase()
    if (ext && !MD_EXTENSIONS.has(ext)) {
      throw fail(400, `只接受 ${[...MD_EXTENSIONS].join(' / ')} 扩展名，收到 ${ext}`)
    }
    const name = ext ? raw : `${raw}.md`
    // resolveDocId 会挡住越界；这里先挡明显不合法的片段
    if (name.includes('\0')) throw fail(400, '文件名里不能有控制字符')
    return name
  }
  const slug = slugify(text(input.title, 120))
  if (!slug) throw fail(400, '标题或 docId 至少给一个：名字不能是空的')
  return `${slug}.md`
}

/** 不覆盖时的去重：`note.md` → `note-2.md` → `note-3.md`… */
async function uniquePath(abs) {
  const dir = path.dirname(abs)
  const ext = path.extname(abs)
  const stem = path.basename(abs, ext)
  for (let index = 2; index < 500; index += 1) {
    const candidate = path.join(dir, `${stem}-${index}${ext}`)
    const exists = await fs
      .access(candidate)
      .then(() => true)
      .catch(() => false)
    if (!exists) return candidate
  }
  throw fail(409, '同名文档太多了，换一个名字')
}

/** 新建时的骨架：标题 + 一句话摘要位，省得每次都从空白开始 */
function templateOf(title, body) {
  if (body) return body.endsWith('\n') ? body : `${body}\n`
  return `# ${title}\n\n> 一句话说明这篇文档要回答什么。\n\n## 正文\n\n`
}

/**
 * 新建文档。
 *
 * 返回 `{ docId, absolutePath }`；调用方自己决定要不要把内容读回来（读回来顺手，
 * 但新建时内容就是刚写的那份，不必多一次磁盘往返）。
 */
export async function createDoc({ title, folder = '', docId = '', body = '', overwrite = false } = {}) {
  const cleanTitle = text(title, 160) || '未命名文档'
  const dir = cleanFolder(folder)
  const relative = dir ? `${dir}/${baseNameOf({ title: cleanTitle, docId })}` : baseNameOf({ title: cleanTitle, docId })
  const abs = resolveDocId(relative)
  if (!abs) throw fail(400, `文档路径不合法：${relative}`)

  const existed = await fs
    .access(abs)
    .then(() => true)
    .catch(() => false)
  if (existed && !overwrite) {
    const unique = await uniquePath(abs)
    await fs.mkdir(path.dirname(unique), { recursive: true })
    const content = templateOf(cleanTitle, body)
    await fs.writeFile(unique, content, 'utf8')
    invalidateMdCache()
    return { docId: toDocId(unique), absolutePath: unique, content, renamed: true }
  }

  await fs.mkdir(path.dirname(abs), { recursive: true })
  const content = templateOf(cleanTitle, body)
  await fs.writeFile(abs, content, 'utf8')
  invalidateMdCache()
  return { docId: toDocId(abs), absolutePath: abs, content, renamed: false, overwritten: existed }
}

/** 整篇覆写（不改路径、不建目录之外的东西）；文件不存在就是 404，不静默新建 */
export async function writeDoc({ docId, content } = {}) {
  const id = text(docId, 200)
  if (!id) throw fail(400, '缺少 docId')
  if (typeof content !== 'string') throw fail(400, 'content 必须是字符串')
  const abs = resolveDocId(id)
  if (!abs) throw fail(400, `文档路径不合法：${id}`)
  const exists = await fs
    .access(abs)
    .then(() => true)
    .catch(() => false)
  if (!exists) throw fail(404, `未找到文档：${id}（新建请走 POST /api/md）`)

  const before = await fs.readFile(abs, 'utf8').catch(() => null)
  if (before) await fs.writeFile(`${abs}.bak`, before, 'utf8')
  await fs.writeFile(abs, content, 'utf8')
  invalidateMdCache()
  return { docId: toDocId(abs), absolutePath: abs, content, chars: content.length }
}

export { MD_DIR }
