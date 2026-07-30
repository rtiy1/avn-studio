import { useState } from 'react';
import { useProjectStore } from '../../stores/projectStore';
import { useUiStore } from '../../stores/uiStore';
import { TEMPLATES, type TemplateId } from '../../services/template';
import { Field, Modal, SectionTitle } from '../../shared/ui';

export function ProjectListPage() {
  const { list, current, createProject, openProject, deleteProject } = useProjectStore();
  const go = useUiStore((s) => s.go);
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [template, setTemplate] = useState<TemplateId>('demo');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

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

  return (
    <div className="h-full overflow-y-auto p-6">
      <SectionTitle
        right={
          <button className="btn-primary" onClick={() => setShowCreate(true)}>
            ＋ 新建项目
          </button>
        }
      >
        项目管理
      </SectionTitle>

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
