import { describe, it, expect, beforeEach } from 'vitest';
import { GitService, type GitFs } from '../src/services/git-service';

// ─── In-memory FS backend for testing ─────────────────────────────────────────

function createMemFs(): GitFs {
  const files = new Map<string, Uint8Array>();
  const mtimes = new Map<string, number>();
  let clock = Date.now();
  const dirs = new Set<string>(['/']);

  function ensureParents(path: string) {
    const parts = path.split('/').filter(Boolean);
    for (let i = 1; i <= parts.length - 1; i++) {
      dirs.add('/' + parts.slice(0, i).join('/'));
    }
  }

  function normPath(p: string): string {
    // Normalize double slashes, resolve . and ..
    const parts = p.split('/').filter(Boolean);
    const resolved: string[] = [];
    for (const part of parts) {
      if (part === '.') continue;
      if (part === '..') { resolved.pop(); continue; }
      resolved.push(part);
    }
    return '/' + resolved.join('/');
  }

  return {
    promises: {
      readFile: async (path: string, opts?: { encoding?: string }) => {
        const np = normPath(path);
        const data = files.get(np);
        if (data === undefined) {
          const err = new Error(`ENOENT: no such file or directory, open '${np}'`);
          (err as NodeJS.ErrnoException).code = 'ENOENT';
          throw err;
        }
        if (opts?.encoding === 'utf8') return new TextDecoder().decode(data);
        return data;
      },
      writeFile: async (path: string, data: Uint8Array | string) => {
        const np = normPath(path);
        ensureParents(np);
        if (typeof data === 'string') {
          files.set(np, new TextEncoder().encode(data));
        } else {
          files.set(np, data instanceof Uint8Array ? data : new Uint8Array(data));
        }
        mtimes.set(np, ++clock);
      },
      unlink: async (path: string) => {
        const np = normPath(path);
        if (!files.has(np)) {
          const err = new Error(`ENOENT: ${np}`);
          (err as NodeJS.ErrnoException).code = 'ENOENT';
          throw err;
        }
        files.delete(np);
      },
      readdir: async (path: string) => {
        const np = normPath(path);
        const prefix = np === '/' ? '/' : np + '/';
        const entries = new Set<string>();
        for (const k of files.keys()) {
          if (k.startsWith(prefix)) {
            const rest = k.slice(prefix.length);
            const seg = rest.split('/')[0];
            if (seg) entries.add(seg);
          }
        }
        for (const d of dirs) {
          if (d.startsWith(prefix) && d !== np) {
            const rest = d.slice(prefix.length);
            const seg = rest.split('/')[0];
            if (seg) entries.add(seg);
          }
        }
        return [...entries];
      },
      mkdir: async (path: string, opts?: { recursive?: boolean }) => {
        const np = normPath(path);
        if (opts?.recursive) {
          const parts = np.split('/').filter(Boolean);
          for (let i = 1; i <= parts.length; i++) {
            dirs.add('/' + parts.slice(0, i).join('/'));
          }
        } else {
          dirs.add(np);
        }
      },
      rmdir: async (path: string) => {
        dirs.delete(normPath(path));
      },
      stat: async (path: string) => {
        const np = normPath(path);
        const isFile = files.has(np);
        const isDir = dirs.has(np);
        if (!isFile && !isDir) {
          const err = new Error(`ENOENT: ${np}`);
          (err as NodeJS.ErrnoException).code = 'ENOENT';
          throw err;
        }
        const mtime = mtimes.get(np) ?? Date.now();
        const size = isFile ? (files.get(np)?.byteLength ?? 0) : 0;
        return {
          isFile: () => isFile,
          isDirectory: () => isDir,
          isSymbolicLink: () => false,
          mode: isFile ? 0o100644 : 0o040000,
          size,
          ino: 0,
          dev: 0,
          uid: 1000,
          gid: 1000,
          mtimeMs: mtime,
          ctimeMs: mtime,
        };
      },
      lstat: async (path: string) => {
        const np = normPath(path);
        const isFile = files.has(np);
        const isDir = dirs.has(np);
        if (!isFile && !isDir) {
          const err = new Error(`ENOENT: ${np}`);
          (err as NodeJS.ErrnoException).code = 'ENOENT';
          throw err;
        }
        const mtime = mtimes.get(np) ?? Date.now();
        const size = isFile ? (files.get(np)?.byteLength ?? 0) : 0;
        return {
          isFile: () => isFile,
          isDirectory: () => isDir,
          isSymbolicLink: () => false,
          mode: isFile ? 0o100644 : 0o040000,
          size,
          ino: 0,
          dev: 0,
          uid: 1000,
          gid: 1000,
          mtimeMs: mtime,
          ctimeMs: mtime,
        };
      },
      readlink: async (path: string) => {
        throw new Error(`ENOENT: readlink not supported: ${path}`);
      },
      symlink: async (_target: string, _path: string) => {
        // no-op for tests
      },
    },
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('GitService', () => {
  let fs: GitFs;
  let svc: GitService;
  const DIR = '/repo';

  beforeEach(async () => {
    fs = createMemFs();
    svc = new GitService({ fs, dir: DIR });
    await svc.init();
  });

  it('init → write file → add → commit → log returns correct entry', async () => {
    // Write a file
    await fs.promises.writeFile(`${DIR}/hello.txt`, 'world');

    // Stage & commit
    await svc.add('hello.txt');
    const oid = await svc.commit('initial commit', { name: 'Tester', email: 'test@example.com' });

    expect(oid).toBeTruthy();
    expect(oid.length).toBe(40); // SHA-1 hex

    // Check log
    const log = await svc.log();
    expect(log.length).toBe(1);
    expect(log[0]!.message).toBe('initial commit\n');
    expect(log[0]!.author).toBe('Tester');
    expect(log[0]!.oid).toBe(oid);
  });

  it('status is clean after commit', async () => {
    await fs.promises.writeFile(`${DIR}/a.txt`, 'alpha');
    await svc.add('a.txt');
    await svc.commit('add a');

    const status = await svc.status();
    expect(status).toEqual([]);
  });

  it('status shows modified/added files', async () => {
    // First commit
    await fs.promises.writeFile(`${DIR}/a.txt`, 'v1');
    await svc.add('a.txt');
    await svc.commit('first');

    // Modify
    await fs.promises.writeFile(`${DIR}/a.txt`, 'v2');
    // Add new file
    await fs.promises.writeFile(`${DIR}/b.txt`, 'new');

    const status = await svc.status();
    // Should have at least one dirty entry
    expect(status.length).toBeGreaterThanOrEqual(1);
    // Check that we detect changes (either a.txt modified or b.txt new)
    const paths = status.map((s) => s.filepath);
    expect(paths.length).toBeGreaterThan(0);
    // b.txt should be detected as a new untracked file (headStatus=0 workdirStatus=2)
    const bStatus = status.find((s) => s.filepath === 'b.txt');
    expect(bStatus).toBeTruthy();
    expect(bStatus!.headStatus).toBe(0);
    expect(bStatus!.workdirStatus).toBe(2);
  });

  it('branch creation and listing', async () => {
    // Need at least one commit to create branches
    await fs.promises.writeFile(`${DIR}/init.txt`, 'init');
    await svc.add('init.txt');
    await svc.commit('init');

    // Default branch
    const cur = await svc.currentBranch();
    expect(cur).toBe('main');

    // Create new branch
    await svc.createBranch('feature-x');
    const branches = await svc.listBranches();
    expect(branches).toContain('main');
    expect(branches).toContain('feature-x');
  });

  it('checkout switches branch', async () => {
    await fs.promises.writeFile(`${DIR}/init.txt`, 'init');
    await svc.add('init.txt');
    await svc.commit('init');

    await svc.createBranch('dev');
    await svc.checkout('dev');

    const cur = await svc.currentBranch();
    expect(cur).toBe('dev');
  });

  it('resetSoft moves HEAD back but keeps files', async () => {
    await fs.promises.writeFile(`${DIR}/a.txt`, 'v1');
    await svc.add('a.txt');
    const oid1 = await svc.commit('first');

    await fs.promises.writeFile(`${DIR}/b.txt`, 'v2');
    await svc.add('b.txt');
    await svc.commit('second');

    // Now reset soft back to first commit
    await svc.resetSoft(oid1);

    const log = await svc.log();
    expect(log[0]!.oid).toBe(oid1);
    expect(log.length).toBe(1);

    // File b.txt should still exist in workdir
    const content = await fs.promises.readFile(`${DIR}/b.txt`);
    expect(content).toBeTruthy();
  });

  it('diffCommit returns correct add entries for initial commit', async () => {
    await fs.promises.writeFile(`${DIR}/x.txt`, 'x');
    await fs.promises.writeFile(`${DIR}/y.txt`, 'y');
    await svc.add('x.txt');
    await svc.add('y.txt');
    const oid = await svc.commit('two files');

    const diff = await svc.diffCommit(oid);
    expect(diff.length).toBe(2);
    expect(diff.every((d) => d.type === 'add')).toBe(true);
    expect(diff.map((d) => d.filepath).sort()).toEqual(['x.txt', 'y.txt']);
  });

  it('multiple commits → log returns in reverse order', async () => {
    await fs.promises.writeFile(`${DIR}/f.txt`, '1');
    await svc.add('f.txt');
    await svc.commit('one');

    await fs.promises.writeFile(`${DIR}/f.txt`, '2');
    await svc.add('f.txt');
    await svc.commit('two');

    await fs.promises.writeFile(`${DIR}/f.txt`, '3');
    await svc.add('f.txt');
    await svc.commit('three');

    const log = await svc.log();
    expect(log.length).toBe(3);
    expect(log[0]!.message).toContain('three');
    expect(log[1]!.message).toContain('two');
    expect(log[2]!.message).toContain('one');
  });
});
