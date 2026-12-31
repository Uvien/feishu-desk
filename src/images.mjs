import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const MAX_SIZE = 8 * 1024 * 1024
// 每段编码后 768 KiB，给宿主的 JSON 信封预留空间。
const CHUNK = 576 * 1024

/** 只允许当前描述中飞书项目的文件下载地址，外站图片由用户在浏览器打开。 */
export function projectImages(description) {
  const urls = new Set()
  const pattern = /(?<![a-z0-9_./@+-])https:\/\/(?:project\.feishu\.cn|project\.larksuite\.com|(?:www\.)?meegle\.com)\/goapi\/v5\/platform\/file\/stream\/download\/[^\s<>"'()\[\]`\\\x00-\x1f，。；、！？（）【】]+/gi
  for (const [url] of String(description).matchAll(pattern)) {
    if (url.length > 8192 || !new URL(url).pathname.startsWith('/goapi/v5/platform/file/stream/download/')) continue
    urls.add(url)
  }
  return [...urls]
}

class ImageError extends Error {}

function imageType(bytes) {
  if (bytes.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'png'
  if (bytes.toString('hex', 0, 3) === 'ffd8ff') return 'jpeg'
  if (/^GIF8[79]a/.test(bytes.toString('latin1', 0, 6))) return 'gif'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp'
}

/** CLI 的签名地址和临时路径不出 Worker，文件类型以实际字节为准。 */
export async function downloadImage(item, url, run) {
  if (projectImages(url)[0] !== url) throw new ImageError('图片地址无效。')
  const dir = await mkdtemp(join(tmpdir(), 'feishu-desk-'))
  try {
    const file = join(dir, 'attachment')
    const result = await run('meegle', [
      'attachment', '+download', url, '--project-key', item.projectKey,
      '--work-item-id', item.id, '--output', file, '--format', 'json',
    ])
    if (result?.error || result?.success === false) throw new Error()
    const info = await lstat(file)
    if (!info.isFile()) throw new Error()
    if (info.size > MAX_SIZE) throw new ImageError('图片超过 8 MiB，请在飞书项目中查看。')
    const bytes = await readFile(file)
    const type = imageType(bytes)
    if (!type) throw new ImageError('无法预览此格式，请在飞书项目中查看。')
    return { bytes, type }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** 每个详情仅保留一次传输，末段读完、换图或中途关闭后自动释放。 */
export function imageHandler(current, download) {
  return async ({ token, index, cursor }, panel) => {
    const session = current(panel, token)
    if (!Number.isInteger(index) || !session.images[index]) throw new Error('图片不在当前工作项中。')
    let transfer = session.transfer
    if (cursor === undefined) {
      if (transfer?.loading) throw new Error('图片正在读取，请稍后再试。')
      transfer = session.transfer = { index, loading: true, offset: 0 }
      try {
        const { bytes, type } = await download(session.item, session.images[index])
        Object.assign(transfer, { bytes, type, loading: false })
      } catch (error) {
        delete session.transfer
        if (error instanceof ImageError) throw error
        throw new Error('无法读取图片，请检查 Meegle CLI 版本、登录状态和附件权限。')
      }
      current(panel, token)
    } else if (!transfer || transfer.index !== index || !transfer.cursor || transfer.cursor !== cursor) {
      throw new Error('图片已过期，请重新查看。')
    }
    const { bytes, type, offset } = transfer
    const chunk = bytes.toString('base64', offset, offset + CHUNK)
    transfer.offset += CHUNK
    if (transfer.offset >= bytes.length) {
      delete session.transfer
      return { chunk, type }
    }
    const next = transfer.cursor = randomUUID()
    setTimeout(() => {
      if (session.transfer?.cursor === next) delete session.transfer
    }, 30_000).unref()
    return { chunk, type, cursor: next }
  }
}
