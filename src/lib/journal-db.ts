// 复用旧的 kv 对象仓库。带前缀的查询只读取相应记录，避免扫描照片、草稿等大对象。
import { createStore, promisifyRequest } from 'idb-keyval'

export const db = createStore('pickday-journal', 'kv')

export function read<T>(store: IDBObjectStore, key: string): Promise<T | undefined> {
  return promisifyRequest(store.get(key))
}

// 所有分区以冒号结尾，分号是字典序中紧随冒号的字符。
function prefixRange(prefix: string) {
  return IDBKeyRange.bound(prefix, prefix.slice(0, -1) + ';', false, true)
}

export function rows<T>(store: IDBObjectStore, prefix: string): Promise<T[]> {
  return promisifyRequest(store.getAll(prefixRange(prefix)))
}

export async function ids(store: IDBObjectStore, prefix: string): Promise<string[]> {
  const keys = await promisifyRequest(store.getAllKeys(prefixRange(prefix)))
  return keys.map((key) => String(key).slice(prefix.length))
}

/**
 * 回调内仅等待本事务的 IndexedDB 请求，图片编码等异步操作必须在事务之外完成。
 * 等到 oncomplete 才算落盘。请求之外的异常（例如结构化克隆失败）也必须主动回滚。
 */
export function write<T>(run: (store: IDBObjectStore) => T | Promise<T>): Promise<T> {
  return db('readwrite', async (store) => {
    const tx = store.transaction
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('手账未能保存，请检查剩余空间'))
    })
    try {
      const value = await run(store)
      await done
      return value
    } catch (error) {
      try {
        tx.abort()
      } catch {
        // 请求出错时浏览器可能已自动中止。
      }
      await done.catch(() => undefined)
      throw error
    }
  })
}
