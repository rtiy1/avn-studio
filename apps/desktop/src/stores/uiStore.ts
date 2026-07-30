import { create } from 'zustand';

export type PageId =
  | 'projects'
  | 'bible'
  | 'script'
  | 'graph'
  | 'preview'
  | 'workshop'
  | 'export'
  | 'git'
  | 'settings';

interface UiState {
  page: PageId;
  /** 剧本工作区当前章节/场景 */
  chapterId: string | null;
  sceneId: string | null;
  /** 预览从该节点启动（null = 章节入口） */
  previewNodeId: string | null;

  go(page: PageId): void;
  /** 打开剧本工作区并定位场景（节点图双击 scene 节点跳转用） */
  openScene(chapterId: string, sceneId: string): void;
  setChapter(chapterId: string | null): void;
  setScene(sceneId: string | null): void;
  startPreviewAt(chapterId: string, nodeId: string | null): void;
}

export const useUiStore = create<UiState>()((set) => ({
  page: 'projects',
  chapterId: null,
  sceneId: null,
  previewNodeId: null,

  go: (page) => set({ page }),
  openScene: (chapterId, sceneId) => set({ page: 'script', chapterId, sceneId }),
  setChapter: (chapterId) => set({ chapterId, sceneId: null }),
  setScene: (sceneId) => set({ sceneId }),
  startPreviewAt: (chapterId, nodeId) => set({ page: 'preview', chapterId, previewNodeId: nodeId }),
}));
