import { motion, AnimatePresence, type Transition } from 'motion/react';
import { MousePointerClick } from 'lucide-react';
import { CaretStyleId } from '../../../types/editor';
import { SegmentedControl, SegmentedOption } from '../SegmentedControl';
import {
  CursorMotionPrefs,
  RenderToggleItemRowFn,
  SettingCardDescriptor,
  SettingItemDescriptor,
  UpdatePrefFn,
} from '../types';

const CARET_STYLE_OPTIONS: readonly SegmentedOption<CaretStyleId>[] = [
  { value: 'bar', label: '竖线' },
  { value: 'block', label: '方块' },
  { value: 'underline', label: '下划线' },
];

const CARET_ENGINE_ITEM_IDS = [
  'item:smooth-caret',
  'item:caret-trail',
  'item:caret-beacon',
];

export interface CursorMotionDomainParams {
  cursorMotion: CursorMotionPrefs;
  darkMode: boolean;
  uiSpring: Transition;
  updatePref: UpdatePrefFn;
}

export function buildCursorMotionItems({
  cursorMotion,
  darkMode,
  uiSpring,
  updatePref,
}: CursorMotionDomainParams): SettingItemDescriptor[] {
  const { expSmoothCaret, caretStyle, expCaretTrail, expCaretBeacon } = cursorMotion;

  return [
    {
      id: 'item:smooth-caret',
      cardId: 'card:caret-engine',
      cardTitle: '光标动效',
      category: 'cursor-motion',
      label: '丝滑光标',
      desc: '平滑移动，支持竖线、方块与下划线',
      keywords: '光标 丝滑 竖线 方块 下划线 caret smooth cursor',
      checked: expSmoothCaret,
      onToggle: () => updatePref('cursorMotion', 'expSmoothCaret', (v) => !v),
      renderExtra: (scopePrefix: string) => (
        <AnimatePresence initial={false}>
          {expSmoothCaret && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={uiSpring}
              className="overflow-hidden"
            >
              <SegmentedControl
                options={CARET_STYLE_OPTIONS}
                value={caretStyle}
                onChange={(val) => updatePref('cursorMotion', 'caretStyle', val)}
                layoutId={`${scopePrefix}-caretStylePill`}
                transition={uiSpring}
                darkMode={darkMode}
                columns={3}
                containerClassName={`grid grid-cols-3 p-0.5 rounded-full mt-1.5 ${
                  darkMode ? 'bg-[#131314]/80' : 'bg-black/[0.05]'
                }`}
                buttonClassName="py-1 rounded-full text-[11px] font-medium text-center transition-colors"
                pillClassName={`rounded-full ${
                  darkMode ? 'bg-[#81C995]' : 'bg-[#0B57D0]'
                }`}
              />
            </motion.div>
          )}
        </AnimatePresence>
      ),
    },
    {
      id: 'item:caret-trail',
      cardId: 'card:caret-engine',
      cardTitle: '光标动效',
      category: 'cursor-motion',
      label: '彗星拖尾',
      desc: '移动或跨行时显示残影轨迹',
      keywords: '光标 彗星 残影 拖尾 trail',
      checked: expCaretTrail,
      onToggle: () => updatePref('cursorMotion', 'expCaretTrail', (v) => !v),
    },
    {
      id: 'item:caret-beacon',
      cardId: 'card:caret-engine',
      cardTitle: '光标动效',
      category: 'cursor-motion',
      label: '聚光脉冲',
      desc: '光标微光聚焦与跨行定位光环',
      keywords: '光标 聚光灯 脉冲 声呐 beacon',
      checked: expCaretBeacon,
      onToggle: () => updatePref('cursorMotion', 'expCaretBeacon', (v) => !v),
    },
  ];
}

export function buildCursorMotionCards(
  renderToggleItemRow: RenderToggleItemRowFn
): SettingCardDescriptor[] {
  return [
    // Card 6: Graduated Cursor & Motion ("光标动效")
    {
      id: 'card:caret-engine',
      category: 'cursor-motion',
      title: '光标动效',
      subtitle: '形态、拖尾与脉冲',
      keywords: '丝滑 物理 光标 形态 彗星 残影 聚光灯 脉冲 caret cursor',
      icon: <MousePointerClick className="w-3.5 h-3.5 text-[var(--accent-success)]" />,
      accentColor: 'text-[var(--accent-success)]',
      itemIds: CARET_ENGINE_ITEM_IDS,
      renderCardBody: (scopePrefix, onItemContextMenu) => (
        <div className="space-y-1.5">
          {CARET_ENGINE_ITEM_IDS.map((itemId) =>
            renderToggleItemRow(itemId, scopePrefix, onItemContextMenu)
          )}
        </div>
      ),
    },
  ];
}
