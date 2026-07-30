import { useMemo, useState } from 'react';
import type { GraphIssue } from '@avn-studio/core';
import { useProjectStore } from '../../stores/projectStore';
import { buildExportZip, downloadZip, validateForExport, type ZipResult } from '../../services/export';
import { Badge, SectionTitle } from '../../shared/ui';

const ISSUE_HINT: Record<GraphIssue['kind'], string> = {
  'dead-end': '非结局节点没有任何出边（死路）',
  unreachable: '从章节入口不可达的节点',
  'dangling-edge': '连线/引用指向不存在的节点、边或场景',
  'bad-condition': '条件表达式语法错误',
  'ending-coverage': '结局覆盖不足',
  'unused-variable': '声明但从未使用的变量',
  'target-compat': '导出目标兼容性问题（如角色名含目标引擎保留字符）',
};

/** 导出向导：validateForExport 校验（error 阻断）→ buildExportZip → 浏览器下载 */
export function ExportPage() {
  const current = useProjectStore((s) => s.current);
  const assets = useProjectStore((s) => s.assets);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ZipResult | null>(null);

  const issues = useMemo(() => (current ? validateForExport(current, assets) : []), [current, assets]);
  if (!current) return null;

  const errors = issues.filter((i) => i.level === 'error');
  const warnings = issues.filter((i) => i.level === 'warning');
  const blocked = errors.length > 0;

  const handleExport = () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const zip = buildExportZip(current, assets);
      setResult(zip);
      downloadZip(zip, `${current.project.title || 'avn-story'}.zip`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const sceneCount = current.chapters.reduce((n, c) => n + c.scenes.length, 0);

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto max-w-2xl">
        <SectionTitle>导出 H5 包</SectionTitle>
        <div className="card mb-4">
          <p className="font-medium">{current.project.title}</p>
          <p className="mt-1 text-xs text-ink-400">
            {current.chapters.length} 章 · {sceneCount} 个场景 · {current.characters.length} 个角色 · {assets.length} 个素材
            {current.project.aigcLabel && ' · 将附加 AIGC 标识'}
          </p>
          <p className="mt-1 text-xs text-ink-400">产物：index.html + player.js + story.json + assets/*，任意静态服务器或双击可玩。</p>
        </div>

        {/* ---- 导出前校验 ---- */}
        <SectionTitle
          right={
            blocked ? (
              <Badge level="error">{errors.length} 个错误（阻断导出）</Badge>
            ) : warnings.length > 0 ? (
              <Badge level="warning">{warnings.length} 个警告</Badge>
            ) : (
              <Badge level="ok">校验通过</Badge>
            )
          }
        >
          导出前校验
        </SectionTitle>
        <div className="mb-5 space-y-1.5">
          {issues.map((issue, i) => (
            <div
              key={i}
              className={`rounded border px-3 py-2 text-xs ${
                issue.level === 'error'
                  ? 'border-red-900/60 bg-red-950/40 text-red-300'
                  : 'border-amber-900/50 bg-amber-950/30 text-amber-300'
              }`}
            >
              <span className="font-mono">[{issue.kind}]</span>{' '}
              {issue.level === 'error' ? `节点 ${issue.nodeId}` : issue.detail}
              <span className="ml-2 text-ink-400">{ISSUE_HINT[issue.kind]}</span>
            </div>
          ))}
          {issues.length === 0 && <p className="text-xs text-ink-400">没有发现问题。</p>}
        </div>
        {blocked && (
          <p className="mb-4 text-xs text-red-300">存在 error 级问题，导出已阻断——到「节点图」页面逐项修复（点击问题可定位节点）。</p>
        )}

        <button className="btn-primary w-full py-2.5" disabled={blocked || busy} onClick={handleExport}>
          {busy ? '打包中…' : '📦 导出并下载 zip'}
        </button>
        {error && <p className="mt-3 text-xs text-red-400">导出失败：{error}</p>}

        {result && (
          <div className="card mt-4">
            <Badge level="ok">导出成功</Badge>
            <p className="mt-2 text-xs text-ink-300">
              共 {result.fileCount} 个文件，压缩后 {(result.sizeBytes / 1024).toFixed(1)} KB。解压后打开 index.html 即可游玩。
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
