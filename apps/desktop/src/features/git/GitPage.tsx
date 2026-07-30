import { useCallback, useEffect, useMemo, useState } from 'react';
import { SectionTitle } from '../../shared/ui';
import { GitService, type CommitInfo, type DiffEntry, type FileStatus } from '../../services/git-service';
import { useProjectStore } from '../../stores/projectStore';

// ─── FS backend (lightning-fs for browser / IndexedDB) ────────────────────────
// In web mode we use a simple in-memory cache; real persistence would use lightning-fs.
// For now, the GitService receives a lazy-initialized FS per project.

let _serviceCache: GitService | null = null;
let _cachedProjectId: string | null = null;

function useGitService(): GitService | null {
  const projectId = useProjectStore((s) => s.current?.id ?? null);

  return useMemo(() => {
    if (!projectId) {
      _serviceCache = null;
      _cachedProjectId = null;
      return null;
    }
    if (_cachedProjectId === projectId && _serviceCache) return _serviceCache;

    // Create a simple in-memory FS for demo purposes.
    // In production this would be lightning-fs backed by IndexedDB.
    const files = new Map<string, Uint8Array | string>();
    const dirs = new Set<string>(['/']);

    const fs = {
      promises: {
        readFile: async (path: string) => {
          const d = files.get(path);
          if (d === undefined) throw new Error(`ENOENT: ${path}`);
          return d;
        },
        writeFile: async (path: string, data: Uint8Array | string) => {
          files.set(path, data);
          // ensure parent dirs
          const parts = path.split('/');
          for (let i = 1; i < parts.length; i++) {
            dirs.add(parts.slice(0, i).join('/') || '/');
          }
        },
        unlink: async (path: string) => { files.delete(path); },
        readdir: async (path: string) => {
          const prefix = path.endsWith('/') ? path : path + '/';
          const entries = new Set<string>();
          for (const k of files.keys()) {
            if (k.startsWith(prefix)) {
              const rest = k.slice(prefix.length);
              const seg = rest.split('/')[0];
              if (seg) entries.add(seg);
            }
          }
          for (const d of dirs) {
            if (d.startsWith(prefix) && d !== path) {
              const rest = d.slice(prefix.length);
              const seg = rest.split('/')[0];
              if (seg) entries.add(seg);
            }
          }
          return [...entries];
        },
        mkdir: async (path: string) => { dirs.add(path); },
        rmdir: async (path: string) => { dirs.delete(path); },
        stat: async (path: string) => {
          const isDir = dirs.has(path);
          const isFile = files.has(path);
          if (!isDir && !isFile) throw new Error(`ENOENT: ${path}`);
          return { isFile: () => isFile, isDirectory: () => isDir, isSymbolicLink: () => false };
        },
        lstat: async (path: string) => {
          const isDir = dirs.has(path);
          const isFile = files.has(path);
          if (!isDir && !isFile) throw new Error(`ENOENT: ${path}`);
          return { isFile: () => isFile, isDirectory: () => isDir, isSymbolicLink: () => false };
        },
        readlink: async (path: string) => {
          throw new Error(`ENOENT: readlink not supported: ${path}`);
        },
        symlink: async () => {
          // no-op
        },
      },
    };

    const dir = `/projects/${projectId}`;
    dirs.add(dir);
    const svc = new GitService({ fs, dir });
    _serviceCache = svc;
    _cachedProjectId = projectId;
    return svc;
  }, [projectId]);
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function GitPage() {
  const svc = useGitService();
  const [commits, setCommits] = useState<CommitInfo[]>([]);
  const [statusList, setStatusList] = useState<FileStatus[]>([]);
  const [branches, setBranches] = useState<string[]>([]);
  const [currentBranch, setCurrentBranch] = useState<string | null>(null);
  const [selectedCommit, setSelectedCommit] = useState<CommitInfo | null>(null);
  const [diff, setDiff] = useState<DiffEntry[]>([]);
  const [commitMsg, setCommitMsg] = useState('');
  const [staged, setStaged] = useState<Set<string>>(new Set());
  const [newBranch, setNewBranch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);

  const refresh = useCallback(async () => {
    if (!svc) return;
    try {
      setLoading(true);
      const [logs, st, br, cur] = await Promise.all([
        svc.log(30).catch(() => [] as CommitInfo[]),
        svc.status().catch(() => [] as FileStatus[]),
        svc.listBranches().catch(() => [] as string[]),
        svc.currentBranch().catch(() => null),
      ]);
      setCommits(logs);
      setStatusList(st);
      setBranches(br);
      setCurrentBranch(cur);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [svc]);

  // Initialize repo if needed
  useEffect(() => {
    if (!svc || initialized) return;
    void (async () => {
      try {
        await svc.currentBranch();
        setInitialized(true);
      } catch {
        // not a git repo yet → init
        await svc.init();
        setInitialized(true);
      }
    })();
  }, [svc, initialized]);

  useEffect(() => {
    if (initialized) void refresh();
  }, [initialized, refresh]);

  // Show diff for selected commit
  useEffect(() => {
    if (!svc || !selectedCommit) {
      setDiff([]);
      return;
    }
    void svc.diffCommit(selectedCommit.oid).then(setDiff).catch(() => setDiff([]));
  }, [svc, selectedCommit]);

  const handleStageToggle = (filepath: string) => {
    setStaged((prev) => {
      const next = new Set(prev);
      if (next.has(filepath)) next.delete(filepath);
      else next.add(filepath);
      return next;
    });
  };

  const handleCommit = async () => {
    if (!svc || !commitMsg.trim() || staged.size === 0) return;
    try {
      setLoading(true);
      for (const f of staged) {
        await svc.add(f);
      }
      await svc.commit(commitMsg.trim());
      setCommitMsg('');
      setStaged(new Set());
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleCheckout = async (branch: string) => {
    if (!svc) return;
    try {
      setLoading(true);
      await svc.checkout(branch);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleCreateBranch = async () => {
    if (!svc || !newBranch.trim()) return;
    try {
      setLoading(true);
      await svc.createBranch(newBranch.trim());
      setNewBranch('');
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleResetSoft = async (oid: string) => {
    if (!svc) return;
    if (!window.confirm(`确定回滚到 ${oid.slice(0, 7)}？（soft reset，工作区文件保留）`)) return;
    try {
      setLoading(true);
      await svc.resetSoft(oid);
      setSelectedCommit(null);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  if (!svc) return <div className="p-6 text-ink-400">请先打开一个项目</div>;

  return (
    <div className="flex h-full">
      {/* 左侧：提交历史 + 暂存区 */}
      <div className="flex w-1/2 flex-col overflow-y-auto border-r border-ink-800 p-4">
        {/* 分支栏 */}
        <div className="mb-4 flex items-center gap-2">
          <span className="text-xs text-ink-400">分支:</span>
          <select
            className="rounded border border-ink-700 bg-ink-800 px-2 py-1 text-xs text-ink-100"
            value={currentBranch ?? ''}
            onChange={(e) => void handleCheckout(e.target.value)}
          >
            {branches.map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
          <input
            className="ml-2 rounded border border-ink-700 bg-ink-800 px-2 py-1 text-xs text-ink-200 placeholder:text-ink-500"
            placeholder="新分支名"
            value={newBranch}
            onChange={(e) => setNewBranch(e.target.value)}
          />
          <button className="btn-primary px-2 py-1 text-xs" onClick={() => void handleCreateBranch()}>
            新建
          </button>
        </div>

        {error && <p className="mb-2 text-xs text-red-400">{error}</p>}

        {/* 工作区变更 */}
        <SectionTitle>工作区变更</SectionTitle>
        {statusList.length === 0 ? (
          <p className="mb-4 text-xs text-ink-400">工作区干净，无待提交变更。</p>
        ) : (
          <div className="mb-4 max-h-40 overflow-y-auto rounded border border-ink-700 bg-ink-850">
            {statusList.map((f) => (
              <label
                key={f.filepath}
                className="flex cursor-pointer items-center gap-2 border-b border-ink-800 px-3 py-1.5 text-xs last:border-b-0 hover:bg-ink-800"
              >
                <input
                  type="checkbox"
                  checked={staged.has(f.filepath)}
                  onChange={() => handleStageToggle(f.filepath)}
                  className="accent-accent-500"
                />
                <span className="flex-1 truncate text-ink-200">{f.filepath}</span>
                <StatusBadge status={f} />
              </label>
            ))}
          </div>
        )}

        {/* 提交 */}
        <div className="mb-4 flex gap-2">
          <input
            className="flex-1 rounded border border-ink-700 bg-ink-800 px-3 py-1.5 text-xs text-ink-100 placeholder:text-ink-500"
            placeholder="提交信息…"
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void handleCommit(); }}
          />
          <button
            className="btn-primary px-3 py-1.5 text-xs"
            disabled={loading || staged.size === 0 || !commitMsg.trim()}
            onClick={() => void handleCommit()}
          >
            提交
          </button>
        </div>

        {/* 提交历史 */}
        <SectionTitle>提交历史</SectionTitle>
        <div className="flex-1 overflow-y-auto">
          {commits.length === 0 && <p className="text-xs text-ink-400">暂无提交记录。</p>}
          {commits.map((c) => (
            <div
              key={c.oid}
              onClick={() => setSelectedCommit(c)}
              className={`mb-1 cursor-pointer rounded border px-3 py-2 text-xs transition-colors ${
                selectedCommit?.oid === c.oid
                  ? 'border-accent-600 bg-accent-500/10'
                  : 'border-ink-700 bg-ink-850 hover:border-ink-600'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-accent-400">{c.oid.slice(0, 7)}</span>
                <span className="text-ink-400">{formatTime(c.timestamp)}</span>
              </div>
              <p className="mt-0.5 truncate text-ink-200">{c.message.split('\n')[0]}</p>
              <p className="text-ink-400">{c.author}</p>
            </div>
          ))}
        </div>
      </div>

      {/* 右侧：Diff 视图 */}
      <div className="flex w-1/2 flex-col overflow-y-auto p-4">
        {selectedCommit ? (
          <>
            <div className="mb-3 flex items-center justify-between">
              <SectionTitle>
                变更详情 — {selectedCommit.oid.slice(0, 7)}
              </SectionTitle>
              <button
                className="rounded border border-red-800 bg-red-950/40 px-2 py-1 text-xs text-red-300 hover:bg-red-900/40"
                onClick={() => void handleResetSoft(selectedCommit.oid)}
              >
                回滚到此版本
              </button>
            </div>
            {diff.length === 0 ? (
              <p className="text-xs text-ink-400">无文件变更（或加载中…）</p>
            ) : (
              <div className="space-y-1">
                {diff.map((d) => (
                  <div
                    key={d.filepath}
                    className={`flex items-center gap-2 rounded border px-3 py-1.5 text-xs ${diffStyle(d.type)}`}
                  >
                    <DiffIcon type={d.type} />
                    <span className="truncate">{d.filepath}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-ink-400">
            选择左侧提交以查看变更详情
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatTime(ts: number): string {
  return new Date(ts * 1000).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function StatusBadge({ status }: { status: FileStatus }) {
  const { headStatus, workdirStatus } = status;
  if (headStatus === 0 && workdirStatus === 2) return <span className="text-green-400">A</span>;
  if (headStatus === 1 && workdirStatus === 2) return <span className="text-amber-400">M</span>;
  if (headStatus === 1 && workdirStatus === 0) return <span className="text-red-400">D</span>;
  return <span className="text-ink-400">?</span>;
}

function DiffIcon({ type }: { type: DiffEntry['type'] }) {
  switch (type) {
    case 'add': return <span className="text-green-400">+</span>;
    case 'modify': return <span className="text-amber-400">~</span>;
    case 'delete': return <span className="text-red-400">−</span>;
  }
}

function diffStyle(type: DiffEntry['type']): string {
  switch (type) {
    case 'add': return 'border-green-900/50 bg-green-950/20 text-green-300';
    case 'modify': return 'border-amber-900/50 bg-amber-950/20 text-amber-300';
    case 'delete': return 'border-red-900/50 bg-red-950/20 text-red-300';
  }
}
