import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  FOCUSABLE_ELEMENT_SELECTOR,
  computeNextFocusTrapIndex,
  filterFocusableElements,
  getFocusableElements,
  getNavigableElementsBySelector,
  isEditableKeyboardTarget,
  isElementHiddenOrDisabled,
  isElementVisibleAndEnabled,
  resolveFocusRestoreTarget,
  type DomFocusableElementLike,
} from '../src/utils/domFocusHelpers';

function makeElement(
  id: string,
  overrides: Partial<DomFocusableElementLike> = {}
): DomFocusableElementLike & { id: string } {
  return {
    id,
    tabIndex: 0,
    disabled: false,
    hidden: false,
    isConnected: true,
    getClientRects: () => ({ length: 1 }),
    focus: () => {},
    ...overrides,
  };
}

describe('domFocusHelpers: zero-React shared DOM focus & editable target utilities', () => {
  it('keeps zero React dependencies and exports FOCUSABLE_ELEMENT_SELECTOR', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/utils/domFocusHelpers.ts'),
      'utf8'
    );
    assert.doesNotMatch(src, /from\s+['"]react['"]/);
    assert.match(FOCUSABLE_ELEMENT_SELECTOR, /button:not\(\[disabled\]\)/);
    assert.match(FOCUSABLE_ELEMENT_SELECTOR, /\[tabindex\]:not\(\[tabindex="-1"\]\)/);
  });

  it('isElementHiddenOrDisabled detects disabled, hidden, aria-hidden, aria-disabled, and hidden/inert ancestors', () => {
    assert.equal(isElementHiddenOrDisabled(makeElement('ok')), false);
    assert.equal(isElementHiddenOrDisabled(makeElement('disabled', { disabled: true })), true);
    assert.equal(isElementHiddenOrDisabled(makeElement('hidden-bool', { hidden: true })), true);
    assert.equal(isElementHiddenOrDisabled(makeElement('hidden-str', { hidden: 'until-found' })), true);
    assert.equal(
      isElementHiddenOrDisabled(
        makeElement('aria-hidden', {
          getAttribute: (name) => (name === 'aria-hidden' ? 'true' : null),
        })
      ),
      true
    );
    assert.equal(
      isElementHiddenOrDisabled(
        makeElement('aria-disabled', {
          getAttribute: (name) => (name === 'aria-disabled' ? 'true' : null),
        })
      ),
      true
    );
    assert.equal(
      isElementHiddenOrDisabled(
        makeElement('inert-child', {
          closest: (sel) => (sel.includes('[inert]') ? {} : null),
        })
      ),
      true
    );
  });

  it('isElementVisibleAndEnabled and filterFocusableElements apply computed style, getClientRects, and tabIndex < 0 checks', () => {
    const ok = makeElement('ok');
    const noRectFn = makeElement('no-rect-fn', { getClientRects: undefined });
    const zeroRect = makeElement('zero-rect', { getClientRects: () => ({ length: 0 }) });
    const negTab = makeElement('neg-tab', { tabIndex: -1 });
    const displayNone = makeElement('display-none');
    const visibilityHidden = makeElement('visibility-hidden');
    const disabled = makeElement('disabled', { disabled: true });

    const styleFn = (el: DomFocusableElementLike & { id: string }) => {
      if (el.id === 'display-none') return { display: 'none', visibility: 'visible' };
      if (el.id === 'visibility-hidden') return { display: 'block', visibility: 'hidden' };
      return { display: 'block', visibility: 'visible' };
    };

    assert.equal(isElementVisibleAndEnabled(ok, styleFn), true);
    assert.equal(isElementVisibleAndEnabled(noRectFn, styleFn), true);
    assert.equal(isElementVisibleAndEnabled(negTab, styleFn), true);
    assert.equal(isElementVisibleAndEnabled(zeroRect, styleFn), false);
    assert.equal(isElementVisibleAndEnabled(displayNone, styleFn), false);
    assert.equal(isElementVisibleAndEnabled(visibilityHidden, styleFn), false);
    assert.equal(isElementVisibleAndEnabled(disabled, styleFn), false);

    // Without computed style fn (Node fallback)
    assert.equal(isElementVisibleAndEnabled(displayNone, null), true);

    const filtered = filterFocusableElements(
      [ok, noRectFn, zeroRect, negTab, displayNone, visibilityHidden, disabled],
      styleFn
    );
    assert.deepEqual(
      filtered.map((el) => el.id),
      ['ok', 'no-rect-fn']
    );
  });

  it('getNavigableElementsBySelector and getFocusableElements degrade safely in non-DOM Node environment', () => {
    assert.deepEqual(getNavigableElementsBySelector(null, '[role="menuitem"]'), []);
    assert.deepEqual(getFocusableElements(null), []);

    const okItem = makeElement('ok-item');
    const disabledItem = makeElement('disabled-item', { disabled: true });
    const negTabItem = makeElement('neg-tab-item', { tabIndex: -1 });
    const zeroRectItem = makeElement('zero-rect-item', { getClientRects: () => ({ length: 0 }) });
    const noRectFnItem = makeElement('no-rect-fn-item', { getClientRects: undefined });

    let receivedSelector = '';
    const fakeContainer = {
      querySelectorAll: (selector: string) => {
        receivedSelector = selector;
        return [okItem, disabledItem, negTabItem, zeroRectItem, noRectFnItem];
      },
    } as unknown as HTMLElement;

    // getNavigableElementsBySelector keeps negTabItem (e.g. roving tabindex=-1 menuitem/toolbar button)
    const navigable = getNavigableElementsBySelector(fakeContainer, '[role="menuitem"]');
    assert.equal(receivedSelector, '[role="menuitem"]');
    assert.deepEqual(
      navigable.map((el) => (el as unknown as { id: string }).id),
      ['ok-item', 'neg-tab-item', 'no-rect-fn-item']
    );

    // getFocusableElements skips negTabItem and uses FOCUSABLE_ELEMENT_SELECTOR
    const focusables = getFocusableElements(fakeContainer);
    assert.equal(receivedSelector, FOCUSABLE_ELEMENT_SELECTOR);
    assert.deepEqual(
      focusables.map((el) => (el as unknown as { id: string }).id),
      ['ok-item', 'no-rect-fn-item']
    );
  });

  it('computeNextFocusTrapIndex wraps circularly in both directions and handles empty/out-of-bounds indices', () => {
    assert.equal(computeNextFocusTrapIndex(0, 0, false), -1);
    assert.equal(computeNextFocusTrapIndex(0, -2, true), -1);
    assert.equal(computeNextFocusTrapIndex(-1, 3, false), 0);
    assert.equal(computeNextFocusTrapIndex(-1, 3, true), 2);
    assert.equal(computeNextFocusTrapIndex(5, 3, false), 0);
    assert.equal(computeNextFocusTrapIndex(5, 3, true), 2);
    assert.equal(computeNextFocusTrapIndex(0, 3, false), 1);
    assert.equal(computeNextFocusTrapIndex(2, 3, false), 0);
    assert.equal(computeNextFocusTrapIndex(0, 3, true), 2);
    assert.equal(computeNextFocusTrapIndex(1, 3, true), 0);
  });

  it('resolveFocusRestoreTarget follows priority chain: previousEl -> fallbackEl -> proxy textarea -> any textarea -> null', () => {
    const body = makeElement('body');
    const prevOk = makeElement('prev-ok');
    const prevDisconnected = makeElement('prev-disconnected', { isConnected: false });
    const prevDisabled = makeElement('prev-disabled', { disabled: true });
    const prevNoFocus = makeElement('prev-no-focus', { focus: undefined });
    const fallbackOk = makeElement('fallback-ok');
    const proxyTa = makeElement('proxy-ta');
    const plainTa = makeElement('plain-ta');

    const docWithProxy = {
      body,
      querySelector: (sel: string) => {
        if (sel === 'textarea[data-editor-proxy="true"]') return proxyTa;
        if (sel === 'textarea') return plainTa;
        return null;
      },
    };
    const docWithPlainOnly = {
      body,
      querySelector: (sel: string) => (sel === 'textarea' ? plainTa : null),
    };

    assert.equal(resolveFocusRestoreTarget(prevOk, fallbackOk, docWithProxy), prevOk);
    assert.equal(resolveFocusRestoreTarget(prevDisconnected, fallbackOk, docWithProxy), fallbackOk);
    assert.equal(resolveFocusRestoreTarget(prevDisabled, fallbackOk, docWithProxy), fallbackOk);
    assert.equal(resolveFocusRestoreTarget(prevNoFocus, fallbackOk, docWithProxy), fallbackOk);
    assert.equal(resolveFocusRestoreTarget(body, null, docWithProxy), proxyTa);
    assert.equal(resolveFocusRestoreTarget(prevDisconnected, null, docWithPlainOnly), plainTa);
    assert.equal(resolveFocusRestoreTarget(prevDisconnected, null, { body }), null);
  });

  it('isEditableKeyboardTarget covers INPUT/TEXTAREA/SELECT, isContentEditable, contenteditable attr, and safe fallbacks', () => {
    assert.equal(isEditableKeyboardTarget(null), false);
    assert.equal(isEditableKeyboardTarget(undefined), false);
    assert.equal(isEditableKeyboardTarget('INPUT'), false);
    assert.equal(isEditableKeyboardTarget(42), false);
    assert.equal(isEditableKeyboardTarget(true), false);
    assert.equal(isEditableKeyboardTarget({}), false);

    assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT' }), true);
    assert.equal(isEditableKeyboardTarget({ tagName: 'input' }), true);
    assert.equal(isEditableKeyboardTarget({ tagName: 'TEXTAREA' }), true);
    assert.equal(isEditableKeyboardTarget({ tagName: 'textarea' }), true);
    assert.equal(isEditableKeyboardTarget({ tagName: 'SELECT' }), true);
    assert.equal(isEditableKeyboardTarget({ tagName: 'select' }), true);

    assert.equal(isEditableKeyboardTarget({ tagName: 'DIV', isContentEditable: true }), true);
    assert.equal(isEditableKeyboardTarget({ tagName: 'DIV', isContentEditable: false }), false);
    assert.equal(
      isEditableKeyboardTarget({
        tagName: 'DIV',
        isContentEditable: false,
        getAttribute: (name: string) => (name === 'contenteditable' ? '' : null),
      }),
      true
    );
    assert.equal(
      isEditableKeyboardTarget({
        tagName: 'DIV',
        getAttribute: (name: string) => (name === 'contenteditable' ? 'true' : null),
      }),
      true
    );
    assert.equal(
      isEditableKeyboardTarget({
        tagName: 'DIV',
        getAttribute: (name: string) => (name === 'contenteditable' ? 'TRUE' : null),
      }),
      true
    );
    assert.equal(
      isEditableKeyboardTarget({
        tagName: 'DIV',
        getAttribute: (name: string) => (name === 'contenteditable' ? 'false' : null),
      }),
      false
    );
    assert.equal(isEditableKeyboardTarget({ tagName: 'BUTTON' }), false);
  });
});
