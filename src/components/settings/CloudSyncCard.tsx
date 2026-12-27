import { useState } from 'react';
import type { Transition } from 'motion/react';
import {
  Cloud,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Download,
  ShieldCheck,
  Trash2,
  Eye,
  EyeOff,
  GitBranch,
  HardDrive,
} from 'lucide-react';
import type { CloudSyncController } from '../../hooks/useCloudSync';
import {
  ConflictDefaultPolicy,
  CredentialStorageMode,
  WEBDAV_PRESETS,
  WebDavPresetId,
} from '../../services/cloudSync/types';
import { MacSwitch } from '../../utils/markdownRenderer';
import { SegmentedControl, SegmentedOption } from './SegmentedControl';
import {
  SmoothCollapse,
  SmoothPresence,
  SmoothSwap,
  StableLabelSlot,
} from '../MotionPrimitives';

const PROVIDER_OPTIONS: readonly SegmentedOption<'webdav' | 'github'>[] = [
  { value: 'webdav', label: 'WebDAV 云盘' },
  { value: 'github', label: 'GitHub 仓库' },
];

const INTERVAL_OPTIONS: readonly SegmentedOption<number>[] = [
  { value: 0, label: '手动' },
  { value: 1, label: '1 分钟' },
  { value: 5, label: '5 分钟' },
  { value: 15, label: '15 分钟' },
];

const CONFLICT_POLICY_OPTIONS: readonly SegmentedOption<ConflictDefaultPolicy>[] = [
  { value: 'ask', label: '弹窗对比' },
  { value: 'local', label: '保留本地' },
  { value: 'remote', label: '采用远端' },
  { value: 'copy', label: '另存副本' },
];

const CREDENTIAL_MODE_OPTIONS: readonly SegmentedOption<CredentialStorageMode>[] = [
  { value: 'session', label: '仅本次会话内存' },
  { value: 'encrypted-local', label: '本地加密存储' },
];

interface CloudSyncCardProps {
  cloudSync: CloudSyncController;
  darkMode: boolean;
  uiSpring: Transition;
  scopePrefix: string;
}

export function CloudSyncCard({
  cloudSync,
  darkMode,
  uiSpring,
  scopePrefix,
}: CloudSyncCardProps) {
  const {
    config,
    secrets,
    status,
    conflicts,
    lastSyncedAt,
    lastError,
    lastTestResult,
    isTestingConnection,
    pendingCount,
    updateConfig,
    updateSecrets,
    setCredentialStorageMode,
    clearCredentials,
    testConnection,
    syncNow,
    pullOverwriteLocal,
    setConflictModalOpen,
  } = cloudSync;

  const [showSecret, setShowSecret] = useState(false);
  const [ignoreInput, setIgnoreInput] = useState(() => config.ignorePatterns.join(', '));
  const [confirmPullOverwrite, setConfirmPullOverwrite] = useState(false);

  const inputClass = `w-full h-8 px-3 rounded-xl text-xs transition-colors ${
    darkMode
      ? 'bg-[#131314] text-[#E3E3E3] placeholder:text-[var(--text-muted)] border border-white/[0.08] focus:border-[#A8C7FA]/60'
      : 'bg-[#F8FAFD] text-[#1F1F1F] placeholder:text-[var(--text-muted)] border border-black/[0.08] focus:border-[#0B57D0]/60'
  }`;

  const labelClass = `block text-[11px] font-medium mb-1 ${
    darkMode ? 'text-[#C4C7C5]' : 'text-[#444746]'
  }`;

  const mutedTextClass = darkMode ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]';

  const activeWebDavPreset =
    WEBDAV_PRESETS.find((p) => p.id === config.webdav.preset) || WEBDAV_PRESETS[0];

  const handleSelectWebDavPreset = (presetId: WebDavPresetId) => {
    const preset = WEBDAV_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    updateConfig((prev) => ({
      ...prev,
      webdav: {
        ...prev.webdav,
        preset: presetId,
        serverUrl:
          presetId === 'custom'
            ? prev.webdav.serverUrl
            : preset.placeholderUrl,
        rootPath: prev.webdav.rootPath || preset.defaultRootPath,
      },
    }));
  };

  const commitIgnorePatterns = (raw: string) => {
    const parsed = raw
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    updateConfig((prev) => ({ ...prev, ignorePatterns: parsed }));
  };

  const statusMeta = (() => {
    switch (status) {
      case 'syncing':
        return {
          label: '正在同步...',
          badgeCls: darkMode
            ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
            : 'bg-[#D3E3FD] text-[#0B57D0]',
        };
      case 'conflict':
        return {
          label: `存在 ${conflicts.length} 个冲突`,
          badgeCls: darkMode
            ? 'bg-[#F28B82]/15 text-[#F28B82]'
            : 'bg-red-100 text-red-700',
        };
      case 'offline-pending':
        return {
          label: `待同步 (${pendingCount})`,
          badgeCls: darkMode
            ? 'bg-[#FDD663]/15 text-[#FDD663]'
            : 'bg-amber-100 text-amber-800',
        };
      case 'error':
        return {
          label: '同步异常',
          badgeCls: darkMode
            ? 'bg-[#F28B82]/15 text-[#F28B82]'
            : 'bg-red-100 text-red-700',
        };
      case 'synced':
        return {
          label: '已同步',
          badgeCls: darkMode
            ? 'bg-[#81C995]/15 text-[#81C995]'
            : 'bg-emerald-100 text-emerald-800',
        };
      default:
        return {
          label: '未启用',
          badgeCls: darkMode
            ? 'bg-white/[0.06] text-[var(--text-muted)]'
            : 'bg-black/[0.05] text-[var(--text-muted)]',
        };
    }
  })();

  return (
    <div className="space-y-3.5 text-xs">
      {/* Enable toggle + live status pill */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-medium">启用云端双向同步</span>
            <span
              className={`inline-flex items-center justify-center min-w-[78px] px-2 py-0.5 rounded-full text-[11px] font-medium tabular-nums transition-colors duration-150 ${statusMeta.badgeCls}`}
            >
              <SmoothSwap swapKey={statusMeta.label} className="inline-flex">
                {statusMeta.label}
              </SmoothSwap>
            </span>
          </div>
          <p className={`text-[11px] mt-0.5 ${mutedTextClass}`}>
            支持 WebDAV 与 GitHub 仓库增量同步，自动解除长文档缓存限制
          </p>
        </div>
        <MacSwitch
          checked={config.enabled}
          onChange={() => updateConfig((prev) => ({ ...prev, enabled: !prev.enabled }))}
          darkMode={darkMode}
        />
      </div>

      {/* Provider Switcher */}
      <div className="space-y-1.5">
        <span className={labelClass}>远端存储提供方</span>
        <SegmentedControl
          options={PROVIDER_OPTIONS}
          value={config.provider}
          onChange={(provider) => updateConfig((prev) => ({ ...prev, provider }))}
          layoutId={`${scopePrefix}-cloudSyncProviderPill`}
          transition={uiSpring}
          darkMode={darkMode}
          columns={2}
          containerClassName="grid grid-cols-2 gap-1"
          buttonClassName="py-1.5 rounded-full text-xs font-medium text-center transition-colors"
        />
      </div>

      {/* Provider-specific fields */}
      <SmoothSwap swapKey={config.provider} as="div" y={4} scale={0.99}>
      {config.provider === 'webdav' ? (
        <div className="space-y-2.5">
          {/* WebDAV Quick Presets */}
          <div className="flex flex-wrap gap-1.5">
            {WEBDAV_PRESETS.map((preset) => {
              const active = config.webdav.preset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectWebDavPreset(preset.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? darkMode
                        ? 'bg-[#A8C7FA] text-[#062E6F]'
                        : 'bg-[#0B57D0] text-white'
                      : darkMode
                      ? 'bg-white/[0.06] text-[#C4C7C5] hover:bg-white/[0.11]'
                      : 'bg-black/[0.05] text-[#444746] hover:bg-black/[0.09]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <p className={`text-[11px] leading-relaxed ${mutedTextClass}`}>
            <HardDrive className="w-3 h-3 inline mr-1 -mt-0.5" />
            {activeWebDavPreset.hint}
          </p>

          <div>
            <label className={labelClass}>WebDAV 服务地址（HTTPS）</label>
            <input
              type="url"
              value={config.webdav.serverUrl}
              onChange={(e) =>
                updateConfig((prev) => ({
                  ...prev,
                  webdav: { ...prev.webdav, serverUrl: e.target.value },
                }))
              }
              placeholder={activeWebDavPreset.placeholderUrl}
              className={`${inputClass} font-editorial-mono`}
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={labelClass}>用户名 / 邮箱</label>
              <input
                type="text"
                value={config.webdav.username}
                onChange={(e) =>
                  updateConfig((prev) => ({
                    ...prev,
                    webdav: { ...prev.webdav, username: e.target.value },
                  }))
                }
                placeholder="account@example.com"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>远端根目录路径</label>
              <input
                type="text"
                value={config.webdav.rootPath}
                onChange={(e) =>
                  updateConfig((prev) => ({
                    ...prev,
                    webdav: { ...prev.webdav, rootPath: e.target.value },
                  }))
                }
                placeholder="/TeRiRi's Home"
                className={`${inputClass} font-editorial-mono`}
              />
            </div>
          </div>

          <div>
            <label className={labelClass}>应用专用密码</label>
            <div className="relative">
              <input
                type={showSecret ? 'text' : 'password'}
                value={secrets.webdavPassword}
                onChange={(e) => void updateSecrets({ webdavPassword: e.target.value })}
                placeholder="仅在内存中透传，绝不写入工作区文件或日志"
                autoComplete="off"
                className={`${inputClass} pr-8 font-editorial-mono`}
              />
              <button
                type="button"
                onClick={() => setShowSecret((v) => !v)}
                title={showSecret ? '隐藏凭据' : '显示凭据'}
                className={`absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full cursor-pointer ${mutedTextClass}`}
              >
                <SmoothSwap swapKey={showSecret} className="inline-flex">
                  {showSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </SmoothSwap>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <p className={`text-[11px] leading-relaxed ${mutedTextClass}`}>
            <GitBranch className="w-3 h-3 inline mr-1 -mt-0.5" />
            使用 GitHub Trees 与 Contents API 按 SHA 指纹增量同步，每次变更自动生成简洁中文提交记录
          </p>

          <div>
            <label className={labelClass}>目标仓库（owner/repo）</label>
            <input
              type="text"
              value={config.github.repo}
              onChange={(e) =>
                updateConfig((prev) => ({
                  ...prev,
                  github: { ...prev.github, repo: e.target.value },
                }))
              }
              placeholder="username/my-notes"
              className={`${inputClass} font-editorial-mono`}
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={labelClass}>分支名称</label>
              <input
                type="text"
                value={config.github.branch}
                onChange={(e) =>
                  updateConfig((prev) => ({
                    ...prev,
                    github: { ...prev.github, branch: e.target.value },
                  }))
                }
                placeholder="main"
                className={`${inputClass} font-editorial-mono`}
              />
            </div>
            <div>
              <label className={labelClass}>子目录映射（可选）</label>
              <input
                type="text"
                value={config.github.rootPath}
                onChange={(e) =>
                  updateConfig((prev) => ({
                    ...prev,
                    github: { ...prev.github, rootPath: e.target.value },
                  }))
                }
                placeholder="留空则映射仓库根目录"
                className={`${inputClass} font-editorial-mono`}
              />
            </div>
          </div>

          <div>
            <label className={labelClass}>Fine-grained Personal Access Token (PAT)</label>
            <div className="relative">
              <input
                type={showSecret ? 'text' : 'password'}
                value={secrets.githubToken}
                onChange={(e) => void updateSecrets({ githubToken: e.target.value })}
                placeholder="github_pat_..."
                autoComplete="off"
                className={`${inputClass} pr-8 font-editorial-mono`}
              />
              <button
                type="button"
                onClick={() => setShowSecret((v) => !v)}
                title={showSecret ? '隐藏凭据' : '显示凭据'}
                className={`absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full cursor-pointer ${mutedTextClass}`}
              >
                <SmoothSwap swapKey={showSecret} className="inline-flex">
                  {showSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </SmoothSwap>
              </button>
            </div>
          </div>
        </div>
      )}
      </SmoothSwap>

      {/* Credential Security Mode + One-Click Clear */}
      <div className="space-y-1.5 pt-1">
        <div className="flex items-center justify-between">
          <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${darkMode ? 'text-[#C4C7C5]' : 'text-[#444746]'}`}>
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent-success)]" />
            <span>凭据安全策略</span>
          </span>
          <button
            type="button"
            onClick={() => void clearCredentials()}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
              darkMode
                ? 'text-[#F28B82] hover:bg-[#F28B82]/15'
                : 'text-red-600 hover:bg-red-50'
            }`}
          >
            <Trash2 className="w-3 h-3" />
            <span>一键清除凭据</span>
          </button>
        </div>
        <SegmentedControl
          options={CREDENTIAL_MODE_OPTIONS}
          value={config.credentialStorageMode}
          onChange={(mode) => void setCredentialStorageMode(mode)}
          layoutId={`${scopePrefix}-cloudSyncCredModePill`}
          transition={uiSpring}
          darkMode={darkMode}
          columns={2}
          containerClassName="grid grid-cols-2 gap-1"
          buttonClassName="py-1 rounded-full text-[11px] font-medium text-center transition-colors"
        />
      </div>

      {/* Sync Interval & Conflict Policy */}
      <div className="space-y-2 pt-1">
        <div>
          <span className={labelClass}>后台定时同步周期</span>
          <SegmentedControl
            options={INTERVAL_OPTIONS}
            value={config.autoSyncIntervalMinutes}
            onChange={(mins) =>
              updateConfig((prev) => ({ ...prev, autoSyncIntervalMinutes: mins }))
            }
            layoutId={`${scopePrefix}-cloudSyncIntervalPill`}
            transition={uiSpring}
            darkMode={darkMode}
            columns={4}
            containerClassName="grid grid-cols-4 gap-1"
            buttonClassName="py-1 rounded-full text-[11px] font-medium text-center transition-colors tabular-nums"
          />
        </div>

        <div>
          <span className={labelClass}>双端并发冲突默认策略</span>
          <SegmentedControl
            options={CONFLICT_POLICY_OPTIONS}
            value={config.conflictPolicy}
            onChange={(policy) =>
              updateConfig((prev) => ({ ...prev, conflictPolicy: policy }))
            }
            layoutId={`${scopePrefix}-cloudSyncConflictPolicyPill`}
            transition={uiSpring}
            darkMode={darkMode}
            columns={4}
            containerClassName="grid grid-cols-4 gap-1"
            buttonClassName="py-1 rounded-full text-[11px] font-medium text-center transition-colors"
          />
        </div>

        <div>
          <label className={labelClass}>忽略路径规则（逗号分隔）</label>
          <input
            type="text"
            value={ignoreInput}
            onChange={(e) => setIgnoreInput(e.target.value)}
            onBlur={() => commitIgnorePatterns(ignoreInput)}
            placeholder=".git, .*, *.tmp, *.swp"
            className={`${inputClass} font-editorial-mono`}
          />
        </div>

        <label className="flex items-center justify-between gap-2 pt-0.5 cursor-pointer select-none">
          <span className={`text-[11px] ${mutedTextClass}`}>
            允许同步 <code className="font-editorial-mono">Gemini 联动.txt</code>（默认忽略以防开发态污染）
          </span>
          <input
            type="checkbox"
            checked={config.includeGeminiHub}
            onChange={(e) =>
              updateConfig((prev) => ({ ...prev, includeGeminiHub: e.target.checked }))
            }
            className="accent-[var(--accent-primary)] cursor-pointer"
          />
        </label>
      </div>

      {/* Connection Test Result / Error Feedback */}
      <SmoothCollapse open={Boolean(lastTestResult)}>
        {lastTestResult && (
          <div
            className={`flex items-start gap-2 px-3 py-2 rounded-xl text-[11px] leading-relaxed ${
              lastTestResult.ok
                ? darkMode
                  ? 'bg-[#81C995]/12 text-[#81C995]'
                  : 'bg-emerald-50 text-emerald-800'
                : darkMode
                ? 'bg-[#F28B82]/12 text-[#F28B82]'
                : 'bg-red-50 text-red-700'
            }`}
          >
            {lastTestResult.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            )}
            <span>{lastTestResult.message}</span>
          </div>
        )}
      </SmoothCollapse>

      <SmoothCollapse open={Boolean(lastError && !lastTestResult)}>
        {lastError && !lastTestResult && (
          <div
            className={`flex items-start gap-2 px-3 py-2 rounded-xl text-[11px] leading-relaxed ${
              darkMode ? 'bg-[#F28B82]/12 text-[#F28B82]' : 'bg-red-50 text-red-700'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{lastError}</span>
          </div>
        )}
      </SmoothCollapse>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          disabled={isTestingConnection}
          onClick={() => void testConnection()}
          className={`inline-flex items-center justify-center gap-1.5 h-8 min-w-[96px] px-3.5 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
            darkMode
              ? 'bg-white/[0.08] hover:bg-white/[0.14] text-[#E3E3E3]'
              : 'bg-black/[0.06] hover:bg-black/[0.11] text-[#1F1F1F]'
          }`}
        >
          <Cloud className={`w-3.5 h-3.5 shrink-0 ${isTestingConnection ? 'animate-pulse' : ''}`} />
          <StableLabelSlot
            activeKey={isTestingConnection ? 'testing' : 'idle'}
            label={isTestingConnection ? '测试中...' : '测试连接'}
            reserveLabels={['测试中...', '测试连接']}
          />
        </button>

        <button
          type="button"
          disabled={status === 'syncing' || !config.enabled}
          onClick={() => void syncNow(false)}
          className={`inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-45 ${
            darkMode
              ? 'bg-[#A8C7FA] text-[#062E6F] hover:bg-[#BBD4FB]'
              : 'bg-[#0B57D0] text-white hover:bg-[#0842A0]'
          }`}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${status === 'syncing' ? 'animate-spin' : ''}`} />
          <span>立即双向同步</span>
        </button>

        <SmoothSwap swapKey={confirmPullOverwrite} className="inline-flex items-center">
          {!confirmPullOverwrite ? (
            <button
              type="button"
              disabled={status === 'syncing' || !config.enabled}
              onClick={() => setConfirmPullOverwrite(true)}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-45 ${
                darkMode
                  ? 'bg-white/[0.06] hover:bg-white/[0.12] text-[#C4C7C5]'
                  : 'bg-black/[0.05] hover:bg-black/[0.09] text-[#444746]'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>拉取覆盖本地</span>
            </button>
          ) : (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setConfirmPullOverwrite(false);
                  void pullOverwriteLocal();
                }}
                className="inline-flex items-center h-8 px-3 rounded-lg text-xs font-medium bg-[var(--accent-danger)] text-[var(--accent-on-danger)] hover:opacity-90 cursor-pointer"
              >
                确认拉取覆盖
              </button>
              <button
                type="button"
                onClick={() => setConfirmPullOverwrite(false)}
                className={`inline-flex items-center h-8 px-2.5 rounded-lg text-xs cursor-pointer ${mutedTextClass}`}
              >
                取消
              </button>
            </div>
          )}
        </SmoothSwap>

        <SmoothPresence show={conflicts.length > 0} className="inline-flex">
          <button
            type="button"
            onClick={() => setConflictModalOpen(true)}
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium cursor-pointer tabular-nums ${
              darkMode
                ? 'bg-[#F28B82]/20 text-[#F28B82] hover:bg-[#F28B82]/30'
                : 'bg-red-100 text-red-700 hover:bg-red-200'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>处理冲突 ({conflicts.length})</span>
          </button>
        </SmoothPresence>
      </div>

      <SmoothCollapse open={Boolean(lastSyncedAt)}>
        {lastSyncedAt && (
          <div className={`text-[11px] font-editorial-mono tabular-nums ${mutedTextClass}`}>
            上次同步：{new Date(lastSyncedAt).toLocaleString('zh-CN')}
          </div>
        )}
      </SmoothCollapse>
    </div>
  );
}
