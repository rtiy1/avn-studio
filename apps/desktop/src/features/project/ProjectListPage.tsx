import { useRef, useState } from 'react';
import type { InputHTMLAttributes } from 'react';
import type { ImportReport } from '@avn-studio/exporter/browser';
import { useProjectStore } from '../../stores/projectStore';
import { useUiStore } from '../../stores/uiStore';
import { TEMPLATES, type TemplateId } from '../../services/template';
import { Badge, Field, Modal, SectionTitle } from '../../shared/ui';
import { importEngineFolder } from './importProject';

/** 目录选择器属性（webkitdirectory 不在 React 类型内，经断言注入） */
const DIRECTORY_PROPS = { webkitdirectory: '', directory: '' } as unknown as InputHTMLAttributes<HTMLInputElement>;

export function ProjectListPage() {
  const { list, current, createProject, openProject, deleteProject, refreshList } = useProjectStore();
  const go = useUiStore((s) => s.go);
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [template, setTemplate] = useState<TemplateId>('demo');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const dirInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [imported, setImported] = useState<{ title: string; engine: string; report: ImportReport } | null>(null);

  const handleCreate = async () => {
    setBusy(true);
    try {
      await createProject(title.trim(), template);
      setShowCreate(false);
      setTitle('');
      go('script');
    } finally {
      setBusy(false);
    }
  };

  /** 选中文件夹 → 识别引擎并导入为新项目，完成后弹出导入报告 */
  const handleImport = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setImporting(true);
    setImportError(null);
    try {
      const outcome = await importEngineFolder(files);
      await refreshList();
      await openProject(outcome.data.id);
      setImported({
        title: outcome.data.project.title,
        engine: outcome.engine === 'webgal' ? 'WebGAL' : "Ren'Py",
        report: outcome.result.report,
      });
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
      if (dirInputRef.current) dirInputRef.current.value = '';
    }
  };

  return (
    <div className="h-full overflow-y-auto p-6">
      <SectionTitle
        right={
          <div className="flex gap-2">
            <button className="btn-secondary" disabled={importing} onClick={() => dirInputRef.current?.click()}>
              {importing ? '导入中…' : '导入已有项目'}
            </button>
            <button className="btn-primary" onClick={() => setShowCreate(true)}>
              ＋ 新建项目
            </button>
          </div>
        }
      >
        项目管理
      </SectionTitle>
      {/* 隐藏目录选择器：选 WebGAL / Ren'Py 工程文件夹（反向导入，技术方案 §6.4） */}
      <input
        ref={dirInputRef}
        type="file"
        multiple
        className="hidden"
        {...DIRECTORY_PROPS}
        onChange={(e) => void handleImport(e.target.files)}
      />

      {list.length === 0 ? (
        <div className="card mt-8 text-center text-sm text-ink-400">
          还没有项目。点击「新建项目」，选择示例模板可一键体验完整流程（剧本 → 节点图 → 预览 → 导出）。
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((meta) => (
            <div key={meta.id} className={`card ${current?.id === meta.id ? 'border-accent-500/60' : ''}`}>
              <p className="truncate font-medium">{meta.title}</p>
              <p className="mt-1 text-xs text-ink-400">更新于 {new Date(meta.updatedAt).toLocaleString()}</p>
              <div className="mt-3 flex gap-2">
                <button
                  className="btn-secondary flex-1"
                  onClick={() => {
                    void openProject(meta.id).then(() => go('script'));
                  }}
                >
                  打开
                </button>
                <button className="btn-danger" onClick={() => setDeleting(meta.id)}>
                  删除
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 新建 */}
      <Modal open={showCreate} onOpenChange={setShowCreate} title="新建项目">
        <Field label="作品标题" hint="选择示例模板时留空则使用模板自带标题">
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="我的视觉小说" />
        </Field>
        <Field label="模板">
          <div className="space-y-2">
            {TEMPLATES.map((t) => (
              <label
                key={t.id}
                className={`block cursor-pointer rounded-md border p-3 ${
                  template === t.id ? 'border-accent-500 bg-accent-500/10' : 'border-ink-600 hover:border-ink-400'
                }`}
              >
                <input type="radio" className="hidden" checked={template === t.id} onChange={() => setTemplate(t.id)} />
                <p className="text-sm font-medium">{t.name}</p>
                <p className="mt-0.5 text-xs text-ink-400">{t.description}</p>
              </label>
            ))}
          </div>
        </Field>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setShowCreate(false)}>
            取消
          </button>
          <button className="btn-primary" disabled={busy} onClick={() => void handleCreate()}>
            {busy ? '创建中…' : '创建'}
          </button>
        </div>
      </Modal>

      {/* 导入报告：跳过行明细 + 警告，确认后进入编辑 */}
      <Modal
        open={imported !== null}
        onOpenChange={(o) => {
          if (!o) {
            setImported(null);
            go('script');
          }
        }}
        title="导入完成"
        wide
      >
        {imported ? (
          <div className="space-y-3 text-sm">
            <p>
              已从 <Badge level="ok">{imported.engine}</Badge> 工程导入「{imported.title}」。
              {imported.report.skipped.length > 0
                ? `共跳过 ${imported.report.skipped.length} 行不支持的语法：`
                : '未发现不支持的语法。'}
            </p>
            {imported.report.skipped.length > 0 ? (
              <ul className="max-h-48 space-y-1 overflow-y-auto rounded border border-ink-700 bg-ink-950/50 p-2 text-xs">
                {imported.report.skipped.slice(0, 50).map((s, i) => (
                  <li key={i} className="text-ink-400">
                    <span className="text-ink-300">
                      {s.file}:{s.line}
                    </span>{' '}
                    <code className="text-amber-300/80">{s.content}</code> — {s.reason}
                  </li>
                ))}
                {imported.report.skipped.length > 50 ? <li>…共 {imported.report.skipped.length} 行</li> : null}
              </ul>
            ) : null}
            {imported.report.warnings.length > 0 ? (
              <ul className="space-y-1 text-xs text-amber-300/90">
                {imported.report.warnings.map((w, i) => (
                  <li key={i}>⚠ {w}</li>
                ))}
              </ul>
            ) : null}
            <div className="flex justify-end">
              <button
                className="btn-primary"
                onClick={() => {
                  setImported(null);
                  go('script');
                }}
              >
                开始编辑
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* 导入失败 */}
      <Modal open={importError !== null} onOpenChange={(o) => !o && setImportError(null)} title="导入失败">
        <p className="text-sm text-ink-300">{importError}</p>
        <div className="mt-4 flex justify-end">
          <button className="btn-ghost" onClick={() => setImportError(null)}>
            关闭
          </button>
        </div>
      </Modal>

      {/* 删除确认 */}
      <Modal open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)} title="删除项目">
        <p className="text-sm text-ink-300">
          确认删除「{list.find((m) => m.id === deleting)?.title}」？项目数据与素材将从本地存储移除，不可恢复。
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setDeleting(null)}>
            取消
          </button>
          <button
            className="btn-danger"
            onClick={() => {
              if (deleting) void deleteProject(deleting);
              setDeleting(null);
            }}
          >
            确认删除
          </button>
        </div>
      </Modal>
    </div>
  );
}
