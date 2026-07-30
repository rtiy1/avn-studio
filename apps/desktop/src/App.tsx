import { lazy, Suspense } from 'react';
import { useProjectStore } from './stores/projectStore';
import { useUiStore, type PageId } from './stores/uiStore';
import { ProjectListPage } from './features/project/ProjectListPage';
import { BiblePage } from './features/project/BiblePage';
import { SettingsPage } from './features/settings/SettingsPage';
import { ScriptPage } from './features/script/ScriptPage';
import { GraphPage } from './features/graph/GraphPage';
import { PreviewPage } from './features/preview/PreviewPage';
import { WorkshopPage } from './features/workshop/WorkshopPage';
import { ExportPage } from './features/export/ExportPage';
import { Empty } from './shared/ui';

const GitPage = lazy(() => import('./features/git/GitPage'));

const NAV: { id: PageId; label: string; icon: string; needsProject: boolean }[] = [
  { id: 'projects', label: '项目', icon: '📁', needsProject: false },
  { id: 'bible', label: '设定集', icon: '📖', needsProject: true },
  { id: 'script', label: '剧本', icon: '✍️', needsProject: true },
  { id: 'graph', label: '节点图', icon: '🕸️', needsProject: true },
  { id: 'preview', label: '预览', icon: '▶️', needsProject: true },
  { id: 'workshop', label: '工坊', icon: '🎨', needsProject: true },
  { id: 'export', label: '导出', icon: '📦', needsProject: true },
  { id: 'git', label: '版本管理', icon: '🔀', needsProject: true },
  { id: 'settings', label: '设置', icon: '⚙️', needsProject: false },
];

function PageBody({ page }: { page: PageId }) {
  const hasProject = useProjectStore((s) => s.current !== null);
  const go = useUiStore((s) => s.go);

  const item = NAV.find((n) => n.id === page);
  if (item?.needsProject && !hasProject) {
    return (
      <Empty text="尚未打开项目">
        <button className="btn-primary" onClick={() => go('projects')}>
          去项目列表
        </button>
      </Empty>
    );
  }
  switch (page) {
    case 'projects':
      return <ProjectListPage />;
    case 'bible':
      return <BiblePage />;
    case 'script':
      return <ScriptPage />;
    case 'graph':
      return <GraphPage />;
    case 'preview':
      return <PreviewPage />;
    case 'workshop':
      return <WorkshopPage />;
    case 'export':
      return <ExportPage />;
    case 'git':
      return (
        <Suspense fallback={<Empty text="加载中…" />}>
          <GitPage />
        </Suspense>
      );
    case 'settings':
      return <SettingsPage />;
  }
}

export default function App() {
  const page = useUiStore((s) => s.page);
  const go = useUiStore((s) => s.go);
  const current = useProjectStore((s) => s.current);
  const saving = useProjectStore((s) => s.saving);

  return (
    <div className="flex h-full">
      {/* 左侧导航 */}
      <nav className="flex w-44 shrink-0 flex-col border-r border-ink-800 bg-ink-900">
        <div className="flex items-center gap-2 px-4 py-4">
          <span className="text-lg">🎬</span>
          <span className="text-sm font-bold tracking-wide">AVN Studio</span>
        </div>
        <div className="flex-1 space-y-0.5 px-2">
          {NAV.map((item) => (
            <button
              key={item.id}
              onClick={() => go(item.id)}
              className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors ${
                page === item.id ? 'bg-accent-500/15 text-accent-400' : 'text-ink-300 hover:bg-ink-800 hover:text-ink-100'
              }`}
            >
              <span className="text-base leading-none">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </div>
        <div className="border-t border-ink-800 px-4 py-3 text-xs text-ink-400">
          {current ? (
            <>
              <p className="truncate font-medium text-ink-200">{current.project.title}</p>
              <p className="mt-0.5">{saving ? '保存中…' : '已保存'}</p>
            </>
          ) : (
            <p>未打开项目</p>
          )}
        </div>
      </nav>

      {/* 主工作区 */}
      <main className="min-w-0 flex-1 overflow-hidden">
        <PageBody page={page} />
      </main>
    </div>
  );
}
