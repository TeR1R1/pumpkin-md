import React from 'react';
import type { Transition } from 'motion/react';
import { Pin } from 'lucide-react';
import { MacSwitch } from '../../utils/markdownRenderer';
import { SettingItemDescriptor } from './types';
import { SmoothPresence } from '../MotionPrimitives';

export interface SettingToggleRowProps {
  item: SettingItemDescriptor;
  isPinned: boolean;
  darkMode: boolean;
  uiSpring: Transition;
  scopePrefix: string;
  onItemContextMenu?: (e: React.MouseEvent, item: SettingItemDescriptor) => void;
}

export function SettingToggleRow({
  item,
  isPinned,
  darkMode,
  uiSpring,
  scopePrefix,
  onItemContextMenu,
}: SettingToggleRowProps) {
  return (
    <div
      onContextMenu={(e) => {
        if (onItemContextMenu) {
          e.preventDefault();
          e.stopPropagation();
          onItemContextMenu(e, item);
        }
      }}
      title="右键可将此单项独立固定/取消固定到右上角快捷设置"
      className={`group/item rounded-xl px-2 py-1.5 -mx-1 transition-colors ${
        darkMode ? 'hover:bg-white/[0.03]' : 'hover:bg-black/[0.025]'
      }`}
    >
      <div className="flex items-center justify-between gap-3 text-xs">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className={
                darkMode
                  ? 'text-[#E3E3E3] font-medium'
                  : 'text-[#1F1F1F] font-medium'
              }
            >
              {item.label}
            </span>
            <SmoothPresence show={isPinned} className="inline-flex">
              <span
                title="已独立固定到右上角快捷设置"
                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[11px] leading-none font-medium ${
                  darkMode
                    ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                    : 'bg-[#D3E3FD] text-[#0B57D0]'
                }`}
              >
                <Pin className="w-2.5 h-2.5" />
                <span>快捷</span>
              </span>
            </SmoothPresence>
          </div>
          {item.desc && (
            <div className="text-[11px] text-[var(--text-muted)] leading-relaxed mt-0.5">
              {item.desc}
            </div>
          )}
        </div>
        {item.renderControl ? (
          item.renderControl(scopePrefix)
        ) : (
          <MacSwitch
            checked={item.checked}
            onChange={item.onToggle}
            darkMode={darkMode}
            transition={uiSpring}
          />
        )}
      </div>
      {item.renderExtra && item.renderExtra(scopePrefix)}
    </div>
  );
}
