const sharedTextEncoder = new TextEncoder();

/**
 * 计算文本的 UTF-8 字节长度（复用模块级单例 TextEncoder，避免热路径重复实例化）。
 * 位于云同步懒加载边界内部，供 syncPrimitives 与各远端 Provider 共用。
 */
export function getUtf8ByteLength(text: string): number {
  return sharedTextEncoder.encode(text).byteLength;
}
