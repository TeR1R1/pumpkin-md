/**
 * 将纯文本复制到系统剪贴板。
 * 优先使用现代 Clipboard API（navigator.clipboard.writeText），
 * 在不可用或写入失败时降级到临时只读隐藏 textarea + document.execCommand('copy')，
 * 并在 try/finally 中确保清理已挂载的临时节点，防止 DOM 泄漏。
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Clipboard API 写入失败或被权限策略拒绝时，降级至 execCommand 复制
    }
  }

  if (
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    !document.body
  ) {
    return false;
  }

  let tempTextarea: HTMLTextAreaElement | null = null;
  let appended = false;
  try {
    tempTextarea = document.createElement('textarea');
    tempTextarea.value = text;
    tempTextarea.setAttribute('readonly', 'true');
    tempTextarea.style.position = 'fixed';
    tempTextarea.style.opacity = '0';
    document.body.appendChild(tempTextarea);
    appended = true;
    tempTextarea.select();
    return typeof document.execCommand === 'function'
      ? Boolean(document.execCommand('copy'))
      : false;
  } catch {
    return false;
  } finally {
    if (appended && tempTextarea) {
      if (tempTextarea.parentNode) {
        tempTextarea.parentNode.removeChild(tempTextarea);
      } else if (document.body && typeof document.body.removeChild === 'function') {
        document.body.removeChild(tempTextarea);
      }
    }
  }
}
