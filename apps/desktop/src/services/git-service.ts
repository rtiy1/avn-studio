/**
 * Git 服务层 — 基于 isomorphic-git 实现。
 *
 * Web 模式：操作基于内存/IndexedDB 的 fs 后端（lightning-fs 或 memfs）。
 * Tauri 模式：预留接口（可改为 shell 调 system git），当前统一用 isomorphic-git。
 *
 * 注意：isomorphic-git 操作对象是「项目导出的文件」（不是整个 monorepo），
 * 通过 projectDir 指定操作目录。
 */
import git from 'isomorphic-git';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface GitFs {
  promises: {
    readFile: (path: string, options?: { encoding?: string }) => Promise<Uint8Array | string>;
    writeFile: (path: string, data: Uint8Array | string) => Promise<void>;
    unlink: (path: string) => Promise<void>;
    readdir: (path: string) => Promise<string[]>;
    mkdir: (path: string, options?: { recursive?: boolean }) => Promise<void>;
    rmdir: (path: string, options?: { recursive?: boolean }) => Promise<void>;
    stat: (path: string) => Promise<{ isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }>;
    lstat: (path: string) => Promise<{ isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }>;
    readlink: (path: string) => Promise<string>;
    symlink: (target: string, path: string) => Promise<void>;
  };
}

export interface CommitInfo {
  oid: string;
  message: string;
  author: string;
  email: string;
  timestamp: number;
  /** 父 commit oid */
  parents: string[];
}

export interface FileStatus {
  filepath: string;
  /** HEAD vs Working: 0=absent, 1=identical, 2=modified/added */
  headStatus: number;
  /** Working vs Stage: 0=absent, 1=identical, 2=modified */
  workdirStatus: number;
  /** Stage vs HEAD: 0=absent, 1=identical, 2=modified */
  stageStatus: number;
}

export interface DiffEntry {
  filepath: string;
  type: 'add' | 'modify' | 'delete';
}

export interface GitServiceOptions {
  fs: GitFs;
  dir: string;
}

// ─── Service Class ────────────────────────────────────────────────────────────

export class GitService {
  private fs: GitFs;
  private dir: string;

  constructor(opts: GitServiceOptions) {
    this.fs = opts.fs;
    this.dir = opts.dir;
  }

  // ─── Init ─────────────────────────────────────────────────────────────────

  /** 初始化仓库（git init） */
  async init(defaultBranch = 'main'): Promise<void> {
    await git.init({ fs: this.fs, dir: this.dir, defaultBranch });
  }

  // ─── Log ──────────────────────────────────────────────────────────────────

  /** 获取提交历史 */
  async log(depth = 20): Promise<CommitInfo[]> {
    const commits = await git.log({ fs: this.fs, dir: this.dir, depth });
    return commits.map((c) => ({
      oid: c.oid,
      message: c.commit.message,
      author: c.commit.author.name,
      email: c.commit.author.email,
      timestamp: c.commit.author.timestamp,
      parents: c.commit.parent,
    }));
  }

  // ─── Status ───────────────────────────────────────────────────────────────

  /** 获取工作区文件状态矩阵 */
  async status(): Promise<FileStatus[]> {
    const matrix = await git.statusMatrix({ fs: this.fs, dir: this.dir, refresh: true });
    // matrix row = [filepath, HEAD, WORKDIR, STAGE]
    return matrix
      .filter(([, head, workdir, stage]) => !(head === 1 && workdir === 1 && stage === 1))
      .map(([filepath, head, workdir, stage]) => ({
        filepath: filepath as string,
        headStatus: head as number,
        workdirStatus: workdir as number,
        stageStatus: stage as number,
      }));
  }

  // ─── Add ──────────────────────────────────────────────────────────────────

  /** 暂存文件（git add） */
  async add(filepath: string): Promise<void> {
    await git.add({ fs: this.fs, dir: this.dir, filepath });
  }

  /** 批量暂存 */
  async addAll(filepaths: string[]): Promise<void> {
    for (const f of filepaths) {
      await git.add({ fs: this.fs, dir: this.dir, filepath: f });
    }
  }

  // ─── Remove ───────────────────────────────────────────────────────────────

  /** 从暂存区移除已删除文件 */
  async remove(filepath: string): Promise<void> {
    await git.remove({ fs: this.fs, dir: this.dir, filepath });
  }

  // ─── Commit ───────────────────────────────────────────────────────────────

  /** 创建提交 */
  async commit(message: string, author?: { name: string; email: string }): Promise<string> {
    const oid = await git.commit({
      fs: this.fs,
      dir: this.dir,
      message,
      author: author ?? { name: 'AVN Studio', email: 'studio@avn.local' },
    });
    return oid;
  }

  // ─── Branch ───────────────────────────────────────────────────────────────

  /** 当前分支名 */
  async currentBranch(): Promise<string | null> {
    const branch = await git.currentBranch({ fs: this.fs, dir: this.dir });
    return branch ?? null;
  }

  /** 列出所有本地分支 */
  async listBranches(): Promise<string[]> {
    return git.listBranches({ fs: this.fs, dir: this.dir });
  }

  /** 创建新分支 */
  async createBranch(name: string): Promise<void> {
    await git.branch({ fs: this.fs, dir: this.dir, ref: name });
  }

  /** 切换分支（checkout） */
  async checkout(ref: string): Promise<void> {
    await git.checkout({ fs: this.fs, dir: this.dir, ref });
  }

  // ─── Reset (soft) ─────────────────────────────────────────────────────────

  /**
   * 软回滚：将 HEAD 指向指定 commit，保留工作区文件。
   * isomorphic-git 没有直接 reset --soft，但可以通过 writeRef 实现。
   */
  async resetSoft(oid: string): Promise<void> {
    const branch = await this.currentBranch();
    if (!branch) throw new Error('Detached HEAD: cannot soft reset');
    // 将分支引用指向目标 commit
    await git.writeRef({
      fs: this.fs,
      dir: this.dir,
      ref: `refs/heads/${branch}`,
      value: oid,
      force: true,
    });
  }

  // ─── Diff ─────────────────────────────────────────────────────────────────

  /**
   * 获取指定 commit 相对于其父 commit 的变更文件列表。
   * 如果是首次 commit（无父），则所有文件视为 add。
   */
  async diffCommit(oid: string): Promise<DiffEntry[]> {
    const result = await git.readCommit({ fs: this.fs, dir: this.dir, oid });
    const parentOid = result.commit.parent[0] ?? null;

    // 获取目标 commit 的文件列表
    const currentFiles = await git.listFiles({ fs: this.fs, dir: this.dir, ref: oid });

    if (!parentOid) {
      // 首次 commit: 所有文件视为 add
      return currentFiles.map((f) => ({ filepath: f, type: 'add' as const }));
    }

    const parentFiles = await git.listFiles({ fs: this.fs, dir: this.dir, ref: parentOid });
    const parentSet = new Set(parentFiles);
    const currentSet = new Set(currentFiles);
    const entries: DiffEntry[] = [];

    for (const f of currentFiles) {
      if (!parentSet.has(f)) {
        entries.push({ filepath: f, type: 'add' });
      } else {
        // 比较文件内容 oid 来判断是否有修改
        const [curBlob, parBlob] = await Promise.all([
          git.readBlob({ fs: this.fs, dir: this.dir, oid, filepath: f }),
          git.readBlob({ fs: this.fs, dir: this.dir, oid: parentOid, filepath: f }),
        ]);
        if (curBlob.oid !== parBlob.oid) {
          entries.push({ filepath: f, type: 'modify' });
        }
      }
    }

    for (const f of parentFiles) {
      if (!currentSet.has(f)) {
        entries.push({ filepath: f, type: 'delete' });
      }
    }

    return entries;
  }
}
