import { z } from 'zod';
import type { ImageGenAdapter, ImageRequest, ImageResult } from '../types.js';

// ---- 工作流模板 JSON（内置预置） ----
import txt2imgWorkflow from './workflows/txt2img.json' with { type: 'json' };
import img2imgExpressionWorkflow from './workflows/img2img-expression.json' with { type: 'json' };
import consistentCharacterWorkflow from './workflows/consistent-character.json' with { type: 'json' };

export const COMFYUI_WORKFLOWS = {
  txt2img: txt2imgWorkflow,
  'img2img-expression': img2imgExpressionWorkflow,
  'consistent-character': consistentCharacterWorkflow,
} as const;

export type ComfyUIWorkflowId = keyof typeof COMFYUI_WORKFLOWS;

/** ComfyUI 适配器配置 */
export const ComfyUIConfigSchema = z.object({
  baseUrl: z.string().url().default('http://localhost:8188'),
  /** 自定义工作流 JSON 文件路径（可选，为空则用内置模板） */
  workflowTemplate: z.string().optional(),
  /** 默认工作流 ID */
  defaultWorkflow: z.enum(['txt2img', 'img2img-expression', 'consistent-character']).default('txt2img'),
  /** 轮询间隔（ms） */
  pollIntervalMs: z.number().int().min(100).default(1000),
  /** 最大等待时间（ms） */
  maxWaitMs: z.number().int().min(5000).default(120000),
});
export type ComfyUIConfig = z.input<typeof ComfyUIConfigSchema>;

export const COMFYUI_ENDPOINT = 'http://localhost:8188';

/** 依赖注入（测试可 mock） */
export interface ComfyUIDeps {
  fetchImpl?: typeof fetch;
  /** 可选：读取自定义工作流文件 */
  readFile?: (path: string) => Promise<string>;
}

/** 内部：轮询结果 */
interface HistoryOutput {
  images: { filename: string; subfolder: string; type: string }[];
}

/**
 * 用运行时参数替换工作流模板中的占位符。
 * 占位符格式：`"PLACEHOLDER"` 或纯数值占位 `PLACEHOLDER`。
 */
export function fillWorkflowTemplate(
  template: object,
  params: {
    prompt: string;
    negative: string;
    width: number;
    height: number;
    seed: number;
    refImage?: string; // base64 data-url or filename
  },
): object {
  let json = JSON.stringify(template);
  json = json.replace(/\bPROMPT\b/g, escapeJsonValue(params.prompt));
  json = json.replace(/\bNEGATIVE\b/g, escapeJsonValue(params.negative));
  json = json.replace(/\bWIDTH\b/g, String(params.width));
  json = json.replace(/\bHEIGHT\b/g, String(params.height));
  json = json.replace(/\bSEED\b/g, String(params.seed));
  json = json.replace(/\bREF_IMAGE\b/g, escapeJsonValue(params.refImage ?? ''));
  return JSON.parse(json) as object;
}

function escapeJsonValue(s: string): string {
  // 将字符串中会破坏 JSON 的字符转义
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
}

/** 检查 ComfyUI 服务连通性 */
export async function checkComfyUIConnection(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetchImpl(`${baseUrl}/system_stats`);
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 创建 ComfyUI 文生图适配器。
 * 流程：POST /prompt → 轮询 GET /history/{promptId} → GET /view 下载图片 → ImageResult
 */
export function createComfyUIAdapter(config: ComfyUIConfig = {}, deps: ComfyUIDeps = {}): ImageGenAdapter {
  const cfg = ComfyUIConfigSchema.parse(config);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const base = cfg.baseUrl.replace(/\/+$/, '');

  return {
    meta: {
      id: 'comfyui',
      kind: 'image',
      displayName: 'ComfyUI（本地部署）',
      configSchema: ComfyUIConfigSchema,
    },
    supports: { referenceImage: true, batchExpressions: true, transparent: true },

    async generate(req: ImageRequest): Promise<ImageResult> {
      const count = req.count ?? 1;
      const allImages: ImageResult['images'] = [];

      // 选择工作流模板
      let workflow: object;
      if (cfg.workflowTemplate && deps.readFile) {
        const customJson = await deps.readFile(cfg.workflowTemplate);
        workflow = JSON.parse(customJson) as object;
      } else {
        // 根据请求特征自动选模板
        const wfId = selectWorkflow(req, cfg.defaultWorkflow);
        workflow = COMFYUI_WORKFLOWS[wfId];
      }

      for (let i = 0; i < count; i++) {
        const seed = Math.floor(Math.random() * 2147483647);
        const refImage = req.referenceImages?.[0]
          ? await blobToBase64(req.referenceImages[0])
          : undefined;

        const filledWorkflow = fillWorkflowTemplate(workflow, {
          prompt: req.prompt,
          negative: req.negativePrompt ?? '',
          width: req.size.w,
          height: req.size.h,
          seed,
          refImage,
        });

        // 1. POST /prompt 提交
        const promptRes = await fetchImpl(`${base}/prompt`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ prompt: filledWorkflow }),
        });
        if (!promptRes.ok) {
          const detail = await promptRes.text().catch(() => '');
          throw new Error(`ComfyUI /prompt 失败: HTTP ${promptRes.status} ${detail.slice(0, 300)}`);
        }
        const { prompt_id } = (await promptRes.json()) as { prompt_id: string };

        // 2. 轮询 GET /history/{promptId}
        const outputs = await pollHistory(base, prompt_id, fetchImpl, cfg.pollIntervalMs, cfg.maxWaitMs);

        // 3. GET /view 下载输出图片
        for (const img of outputs.images) {
          const viewUrl = `${base}/view?filename=${encodeURIComponent(img.filename)}&subfolder=${encodeURIComponent(img.subfolder)}&type=${encodeURIComponent(img.type)}`;
          const viewRes = await fetchImpl(viewUrl);
          if (!viewRes.ok) {
            throw new Error(`ComfyUI /view 失败: HTTP ${viewRes.status}`);
          }
          const mime = viewRes.headers.get('content-type')?.split(';')[0] || 'image/png';
          const blob = await viewRes.arrayBuffer();
          const dataUrl = arrayBufferToDataUrl(blob, mime);
          allImages.push({ url: dataUrl, mime });
        }
      }

      return { images: allImages };
    },
  };
}

/** 根据请求特征选择工作流模板 */
function selectWorkflow(req: ImageRequest, defaultWf: ComfyUIWorkflowId): ComfyUIWorkflowId {
  if (req.referenceImages && req.referenceImages.length > 0) {
    // 有参考图时：若 prompt 暗示表情 → expression，否则 consistent-character
    if (req.stylePresetId === 'expression' || /表情|emotion|express/i.test(req.prompt)) {
      return 'img2img-expression';
    }
    return 'consistent-character';
  }
  return defaultWf;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  const b64 = btoa(binary);
  const mime = blob.type || 'image/png';
  return `data:${mime};base64,${b64}`;
}

function arrayBufferToDataUrl(buf: ArrayBuffer, mime: string): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

async function pollHistory(
  base: string,
  promptId: string,
  fetchImpl: typeof fetch,
  intervalMs: number,
  maxWaitMs: number,
): Promise<HistoryOutput> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const res = await fetchImpl(`${base}/history/${promptId}`);
    if (!res.ok) {
      throw new Error(`ComfyUI /history 失败: HTTP ${res.status}`);
    }
    const data = (await res.json()) as Record<string, { outputs?: Record<string, HistoryOutput> }>;
    const entry = data[promptId];
    if (entry?.outputs) {
      // 取第一个输出节点的 images
      const outputNodes = Object.values(entry.outputs);
      for (const node of outputNodes) {
        if (node.images && node.images.length > 0) {
          return node;
        }
      }
    }
    // 等待后重试
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`ComfyUI 生成超时（${maxWaitMs}ms），prompt_id=${promptId}`);
}
