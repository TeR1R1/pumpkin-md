import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { copyTextToClipboard } from '../src/utils/clipboardHelpers';

interface MockTextareaElement {
  tagName: string;
  value: string;
  attributes: Record<string, string>;
  style: Record<string, string>;
  parentNode: MockBody | null;
  selected: boolean;
  setAttribute: (name: string, value: string) => void;
  select: () => void;
}

interface MockBody {
  children: MockTextareaElement[];
  appendChild: (node: MockTextareaElement) => MockTextareaElement;
  removeChild: (node: MockTextareaElement) => MockTextareaElement;
}

const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const originalDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');

function setGlobalProp(key: 'navigator' | 'document', value: unknown): void {
  Object.defineProperty(globalThis, key, {
    value,
    configurable: true,
    writable: true,
  });
}

function restoreGlobals(): void {
  if (originalNavigatorDescriptor) {
    Object.defineProperty(globalThis, 'navigator', originalNavigatorDescriptor);
  } else {
    Reflect.deleteProperty(globalThis, 'navigator');
  }
  if (originalDocumentDescriptor) {
    Object.defineProperty(globalThis, 'document', originalDocumentDescriptor);
  } else {
    Reflect.deleteProperty(globalThis, 'document');
  }
}

function createMockDom(options: {
  execCommandImpl?: (command: string) => boolean;
  selectImpl?: () => void;
  omitBody?: boolean;
}) {
  const createdNodes: MockTextareaElement[] = [];
  const body: MockBody = {
    children: [],
    appendChild(node: MockTextareaElement) {
      node.parentNode = body;
      body.children.push(node);
      return node;
    },
    removeChild(node: MockTextareaElement) {
      const idx = body.children.indexOf(node);
      if (idx >= 0) {
        body.children.splice(idx, 1);
      }
      node.parentNode = null;
      return node;
    },
  };

  const mockDocument = {
    body: options.omitBody ? null : body,
    createElement(tag: string): MockTextareaElement {
      const node: MockTextareaElement = {
        tagName: tag,
        value: '',
        attributes: {},
        style: {},
        parentNode: null,
        selected: false,
        setAttribute(name: string, value: string) {
          node.attributes[name] = value;
        },
        select() {
          node.selected = true;
          options.selectImpl?.();
        },
      };
      createdNodes.push(node);
      return node;
    },
    execCommand(command: string): boolean {
      return options.execCommandImpl ? options.execCommandImpl(command) : true;
    },
  };

  return { mockDocument, body, createdNodes };
}

describe('clipboardHelpers', () => {
  afterEach(() => {
    restoreGlobals();
  });

  it('优先使用 navigator.clipboard.writeText 且成功时直接返回 true', async () => {
    const written: string[] = [];
    setGlobalProp('navigator', {
      clipboard: {
        writeText: async (text: string) => {
          written.push(text);
        },
      },
    });
    const { mockDocument, createdNodes } = createMockDom({});
    setGlobalProp('document', mockDocument);

    const ok = await copyTextToClipboard('const a = 1;');
    assert.equal(ok, true);
    assert.deepEqual(written, ['const a = 1;']);
    assert.equal(createdNodes.length, 0);
  });

  it('navigator.clipboard.writeText 失败时降级到临时只读隐藏 textarea 并清理节点', async () => {
    setGlobalProp('navigator', {
      clipboard: {
        writeText: async () => {
          throw new Error('Permission denied');
        },
      },
    });
    const executedCommands: string[] = [];
    const { mockDocument, body, createdNodes } = createMockDom({
      execCommandImpl: (cmd) => {
        executedCommands.push(cmd);
        return true;
      },
    });
    setGlobalProp('document', mockDocument);

    const ok = await copyTextToClipboard('fallback text');
    assert.equal(ok, true);
    assert.deepEqual(executedCommands, ['copy']);
    assert.equal(createdNodes.length, 1);
    assert.equal(createdNodes[0].tagName, 'textarea');
    assert.equal(createdNodes[0].value, 'fallback text');
    assert.equal(createdNodes[0].attributes.readonly, 'true');
    assert.equal(createdNodes[0].style.position, 'fixed');
    assert.equal(createdNodes[0].style.opacity, '0');
    assert.equal(createdNodes[0].selected, true);
    assert.equal(body.children.length, 0);
  });

  it('navigator 缺失时直接走降级复制路径', async () => {
    setGlobalProp('navigator', undefined);
    const { mockDocument, body } = createMockDom({
      execCommandImpl: () => true,
    });
    setGlobalProp('document', mockDocument);

    const ok = await copyTextToClipboard('no navigator');
    assert.equal(ok, true);
    assert.equal(body.children.length, 0);
  });

  it('document.execCommand 返回 false 时返回 false 且清理临时节点', async () => {
    setGlobalProp('navigator', undefined);
    const { mockDocument, body } = createMockDom({
      execCommandImpl: () => false,
    });
    setGlobalProp('document', mockDocument);

    const ok = await copyTextToClipboard('exec false');
    assert.equal(ok, false);
    assert.equal(body.children.length, 0);
  });

  it('document.execCommand 抛异常时安全返回 false 且在 finally 中移除临时 DOM 节点', async () => {
    setGlobalProp('navigator', undefined);
    const { mockDocument, body, createdNodes } = createMockDom({
      execCommandImpl: () => {
        throw new Error('execCommand blocked');
      },
    });
    setGlobalProp('document', mockDocument);

    const ok = await copyTextToClipboard('boom');
    assert.equal(ok, false);
    assert.equal(createdNodes.length, 1);
    assert.equal(body.children.length, 0);
    assert.equal(createdNodes[0].parentNode, null);
  });

  it('textarea.select 抛异常时同样在 finally 中清理临时 DOM 节点', async () => {
    setGlobalProp('navigator', undefined);
    const { mockDocument, body, createdNodes } = createMockDom({
      selectImpl: () => {
        throw new Error('select failed');
      },
    });
    setGlobalProp('document', mockDocument);

    const ok = await copyTextToClipboard('select boom');
    assert.equal(ok, false);
    assert.equal(createdNodes.length, 1);
    assert.equal(body.children.length, 0);
  });

  it('缺少 document 或 document.body 时安全返回 false', async () => {
    setGlobalProp('navigator', undefined);
    setGlobalProp('document', undefined);
    assert.equal(await copyTextToClipboard('no doc'), false);

    const { mockDocument } = createMockDom({ omitBody: true });
    setGlobalProp('document', mockDocument);
    assert.equal(await copyTextToClipboard('no body'), false);
  });
});
