import { UI_RADIUS_CLASSES } from '../../../../theme';
import type { KeySoundProfileId } from '../../../../types/editor';
import { playKeySound, resetKeySoundTimer } from '../../../../utils/soundEngineLoader';
import { SegmentedControl, SegmentedOption } from '../../SegmentedControl';
import { SmoothCollapse } from '../../../MotionPrimitives';
import type { SettingItemDescriptor } from '../../types';
import type { WorkspaceDomainParams } from '../workspace';

const KEY_SOUND_PROFILE_OPTIONS: readonly SegmentedOption<KeySoundProfileId>[] = [
  { value: 'thock', label: '麻将音' },
  { value: 'cream', label: '奶油轴' },
  { value: 'water', label: '水滴音' },
  { value: 'wood', label: '木质音' },
  { value: 'scissor', label: '轻触音' },
];

export function buildKeySoundItem({
  workspace,
  darkMode,
  uiSpring,
  updatePref,
}: WorkspaceDomainParams): SettingItemDescriptor {
  const { expKeySound, keySoundProfile, keySoundVolume } = workspace;

  return {
    id: 'item:key-sound',
    cardId: 'card:key-sound',
    cardTitle: '按键音效',
    category: 'workspace',
    label: '按键音效',
    desc: '5 款音效，支持 1%~500% 音量调节',
    keywords: '按键 音效 机械键盘 麻将音 奶油轴 水滴音 sound',
    checked: expKeySound,
    onToggle: () => {
      updatePref('workspace', 'expKeySound', (v) => {
        if (!v) {
          resetKeySoundTimer();
          playKeySound('KeyA', keySoundProfile, keySoundVolume);
        }
        return !v;
      });
    },
    renderExtra: (scopePrefix: string) => (
      <SmoothCollapse open={expKeySound} transition={uiSpring}>
        <div
          className={`p-2.5 rounded-xl space-y-2.5 mt-1.5 ${
            darkMode ? 'bg-[#131314]/70' : 'bg-black/[0.04]'
          }`}
        >
          <SegmentedControl
            options={KEY_SOUND_PROFILE_OPTIONS}
            value={keySoundProfile}
            onChange={(spId) => {
              updatePref('workspace', 'keySoundProfile', spId);
              resetKeySoundTimer();
              playKeySound('KeyA', spId, keySoundVolume);
            }}
            layoutId={`${scopePrefix}-keySoundProfilePill`}
            transition={uiSpring}
            darkMode={darkMode}
            columns={5}
            containerClassName="grid grid-cols-5 gap-1"
            buttonClassName="py-1.5 rounded-full text-[11px] font-medium text-center transition-colors"
          />

          <div className="flex items-center justify-between gap-2.5 text-[11px]">
            <label
              htmlFor={`${scopePrefix}-key-sound-volume`}
              className="text-[var(--text-muted)] shrink-0"
            >
              音量
            </label>
            <input
              id={`${scopePrefix}-key-sound-volume`}
              type="range"
              aria-label="打字音效音量"
              aria-valuetext={`${Math.round(keySoundVolume * 100)}%`}
              min={0.1}
              max={3.0}
              step={0.05}
              value={Math.min(3.0, keySoundVolume)}
              onChange={(e) => {
                const nextVol = Number(e.target.value);
                updatePref('workspace', 'keySoundVolume', nextVol);
                resetKeySoundTimer();
                playKeySound('KeyA', keySoundProfile, nextVol);
              }}
              className="flex-1 h-1.5 rounded-lg appearance-none bg-[var(--surface-track)] accent-[var(--accent-primary)] cursor-pointer"
            />
            <div className={`flex items-center ${UI_RADIUS_CLASSES.card} px-1.5 py-0.5 bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] focus-ring-within transition-colors`}>
              <input
                type="number"
                aria-label="打字音效音量百分比"
                min={1}
                max={500}
                value={Math.round(keySoundVolume * 100)}
                onChange={(e) => {
                  const raw = Number(e.target.value);
                  if (Number.isNaN(raw)) return;
                  const clamped = Math.max(1, Math.min(500, raw));
                  const nextVol = Number((clamped / 100).toFixed(2));
                  updatePref('workspace', 'keySoundVolume', nextVol);
                }}
                onBlur={() => {
                  resetKeySoundTimer();
                  playKeySound('KeyA', keySoundProfile, keySoundVolume);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                title="输入 1 ~ 500 音量百分比"
                className="no-spin w-9 bg-transparent font-editorial-mono text-[11px] text-[var(--accent-primary)] text-right focus-ring-inner"
              />
              <span className="font-editorial-mono text-[11px] text-[var(--text-muted)] ml-0.5 select-none">
                %
              </span>
            </div>
          </div>
        </div>
      </SmoothCollapse>
    ),
  };
}
