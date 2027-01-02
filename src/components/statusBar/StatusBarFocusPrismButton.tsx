import React from 'react';
import { Sparkles } from 'lucide-react';
import { useFocusPrismSummary } from '../../stores/focusPrismStore';
import { SmoothHorizontalCollapse, useRetainedValue } from '../MotionPrimitives';

export const StatusBarFocusPrismButton = React.memo(function StatusBarFocusPrismButton({
  focusPrismShowcaseOpen,
  onClick,
  'data-testid': testId,
}: {
  focusPrismShowcaseOpen: boolean;
  onClick: () => void;
  'data-testid'?: string;
}) {
  const focusPrismLiveSummary = useFocusPrismSummary();
  const prismActiveInBackground =
    focusPrismLiveSummary.status === 'running' ||
    focusPrismLiveSummary.status === 'paused';
  // 退场收起期间保留最后一次格式化倒计时，避免收起中途闪现空值或重置时间
  const retainedCountdown = useRetainedValue(
    focusPrismLiveSummary.formattedTime,
    prismActiveInBackground
  );

  return (
    <button
      type="button"
      data-testid={testId}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      title={
        prismActiveInBackground
          ? `点击唤出心流专注棱镜（当前剩余 ${focusPrismLiveSummary.formattedTime}）`
          : '按需唤出心流专注光学棱镜'
      }
      className={`inline-flex items-center cursor-pointer transition-colors ${
        focusPrismShowcaseOpen || focusPrismLiveSummary.status === 'running'
          ? 'text-[var(--accent-primary)] font-medium'
          : 'hover:text-[var(--text-primary)]'
      }`}
    >
      <Sparkles className="w-3 h-3 shrink-0 mr-1" />
      <span>棱镜</span>
      <SmoothHorizontalCollapse
        as="span"
        open={prismActiveInBackground}
        data-testid="status-focus-prism-countdown"
        contentClassName="pl-1 font-editorial-mono tabular-nums"
      >
        {retainedCountdown}
      </SmoothHorizontalCollapse>
    </button>
  );
});
