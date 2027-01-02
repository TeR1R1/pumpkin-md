import React from 'react';
import { Link2 } from 'lucide-react';
import { SmoothCollapse } from '../MotionPrimitives';
import type { OutlineSlice } from '../../hooks/useAppSlices';

interface OutlineBacklinksSectionProps {
  backlinks: OutlineSlice['backlinks'];
  hasHeadings: boolean;
  openFileAtLocation: OutlineSlice['openFileAtLocation'];
}

export const OutlineBacklinksSection = React.memo(function OutlineBacklinksSection({
  backlinks,
  hasHeadings,
  openFileAtLocation,
}: OutlineBacklinksSectionProps) {
  return (
    /* 反向引用区块：使用 SmoothCollapse 平滑展开/收起，消除从无到有或清零时的硬跳 */
    <SmoothCollapse open={backlinks.length > 0}>
      <div
        data-testid="outline-backlinks-section"
        className={hasHeadings ? 'mt-3 pt-2' : ''}
      >
        {hasHeadings && (
          <div className="flex items-center justify-between px-2 pb-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
              <Link2 className="w-3 h-3 shrink-0" />
              <span>反向引用 ({backlinks.length})</span>
            </span>
          </div>
        )}
        <div className="max-h-40 overflow-y-auto space-y-1 pr-0.5">
          {backlinks.map((item, idx) => (
            <button
              key={`${item.sourcePath}:${item.line}:${item.offset}:${idx}`}
              type="button"
              data-backlink-source={item.sourcePath}
              onClick={() =>
                openFileAtLocation(
                  item.sourcePath,
                  item.line,
                  item.offset,
                  item.length
                )
              }
              title={`打开「${item.sourceTitle}」第 ${item.line} 行`}
              className="w-full text-left px-2.5 py-1.5 rounded-xl transition-colors duration-100 cursor-pointer hover:bg-[var(--surface-hover)] group"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] truncate">
                  {item.sourceTitle}
                </span>
                <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)] shrink-0">
                  L{item.line}
                </span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                {item.snippet}
              </div>
            </button>
          ))}
        </div>
      </div>
    </SmoothCollapse>
  );
});
