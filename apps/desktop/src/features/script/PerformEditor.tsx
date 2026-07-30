import { useRef } from 'react';
import { useProjectStore } from '../../stores/projectStore';
import { genId, type AssetRecord, type CharacterEx } from '../../storage/types';
import { isCgAsset } from '../workshop/cg';
import {
  ENTER_OPTIONS,
  EXIT_OPTIONS,
  patchPerform,
  POSITION_OPTIONS,
  TRANSITION_OPTIONS,
  type DialogueLine,
  type PerformPatch,
} from './perform-edit';

/**
 * 演出编辑面板：对白行的 Perform 字段可视化编排（技术方案 §3.2）。
 * 所有修改经 patchPerform 归一化后通过 onChange 写回 store；
 * 全部留空时 line 上无 perform 字段（系统按默认规则演出）。
 */
export function PerformEditor(props: {
  line: DialogueLine;
  character?: CharacterEx | undefined;
  onChange: (line: DialogueLine) => void;
}) {
  const { line, character } = props;
  const assets = useProjectStore((s) => s.assets);
  const perform = line.perform ?? {};

  const set = (patch: PerformPatch) => props.onChange(patchPerform(line, patch));

  const images = assets.filter((a) => a.mime.startsWith('image/'));
  const audios = assets.filter((a) => a.mime.startsWith('audio/'));
  // 背景优先列 assets/backgrounds/ 下的素材，其余图片殿后
  const bgImages = [...images].sort((a, b) => Number(b.path.includes('backgrounds')) - Number(a.path.includes('backgrounds')));
  // CG 事件图：assets/cg/ 目录约定（工坊「CG 事件图」页生成）
  const cgImages = images.filter((a) => isCgAsset(a.path));

  // 表情建议：角色卡情绪标签 ∪ 已绑定的立绘表情名
  const expressionHints = [
    ...new Set([...(character?.emotionTags ?? []), ...Object.keys(character?.portraits ?? {})]),
  ];
  const datalistId = `perform-expr-${character?.id ?? 'none'}`;

  return (
    <div className="mt-2 space-y-2 rounded border border-ink-700 bg-ink-900/60 p-3 text-xs">
      {/* 立绘位置 */}
      <PerformRow label="立绘位置">
        <div className="flex rounded border border-ink-700 p-0.5">
          {POSITION_OPTIONS.map((pos) => (
            <button
              key={pos}
              className={`flex-1 rounded px-2 py-0.5 ${
                perform.position === pos ? 'bg-accent-500/20 text-accent-400' : 'text-ink-300 hover:text-ink-100'
              }`}
              title={perform.position === pos ? '再次点击清除' : undefined}
              onClick={() => set({ position: perform.position === pos ? undefined : pos })}
            >
              {pos}
            </button>
          ))}
        </div>
      </PerformRow>

      {/* 表情切换 */}
      <PerformRow label="表情切换">
        <input
          className="input w-full py-0.5 text-xs"
          list={datalistId}
          value={perform.expression ?? ''}
          placeholder={expressionHints.length > 0 ? `如 ${expressionHints.slice(0, 3).join(' / ')}` : '情绪标签，如 smile'}
          onChange={(e) => set({ expression: e.target.value })}
        />
        <datalist id={datalistId}>
          {expressionHints.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </PerformRow>

      {/* 入场 / 退场动画 */}
      <PerformRow label="入场动画">
        <AnimSelect value={perform.enter} options={ENTER_OPTIONS} onChange={(v) => set({ enter: v })} />
      </PerformRow>
      <PerformRow label="退场动画">
        <AnimSelect value={perform.exit} options={EXIT_OPTIONS} onChange={(v) => set({ exit: v })} />
      </PerformRow>

      {/* 背景切换 + 转场 */}
      <PerformRow label="背景切换">
        <AssetSelect
          value={perform.bg}
          assets={bgImages}
          placeholder="（不切换背景）"
          onChange={(v) => set({ bg: v, transition: v !== undefined ? (perform.transition ?? 'fade') : undefined })}
        />
        <select
          className="input w-24 py-0.5 text-xs"
          value={perform.transition ?? 'fade'}
          disabled={perform.bg === undefined}
          title="转场效果"
          onChange={(e) => set({ transition: e.target.value })}
        >
          {TRANSITION_OPTIONS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </PerformRow>

      {/* BGM + 循环 */}
      <PerformRow label="BGM 触发">
        <AssetSelect value={perform.bgm} assets={audios} placeholder="（不触发 BGM）" onChange={(v) => set({ bgm: v })} />
        <label
          className={`flex shrink-0 items-center gap-1 ${perform.bgm === undefined ? 'text-ink-500' : 'text-ink-300'}`}
        >
          <input
            type="checkbox"
            checked={perform.bgmLoop !== false}
            disabled={perform.bgm === undefined}
            onChange={(e) => set({ bgmLoop: e.target.checked ? undefined : false })}
          />
          循环
        </label>
        <AudioImportButton />
      </PerformRow>

      {/* 音效 */}
      <PerformRow label="音效 SFX">
        <AssetSelect value={perform.sfx} assets={audios} placeholder="（无音效）" onChange={(v) => set({ sfx: v })} />
      </PerformRow>

      {/* CG 事件图（全屏覆盖展示，点击关闭） */}
      <PerformRow label="CG 事件图">
        <AssetSelect
          value={perform.cg}
          assets={cgImages}
          placeholder="（不显示 CG）"
          onChange={(v) => set({ cg: v })}
        />
      </PerformRow>

      <p className="pt-1 text-[10px] text-ink-400">
        不配置的项按系统默认规则演出。背景/音频从素材库选择（工坊页可生成背景，音频用「导入」上传）。
      </p>
    </div>
  );
}

function PerformRow(props: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-16 shrink-0 text-ink-400">{props.label}</span>
      {props.children}
    </div>
  );
}

/** 动画下拉：空值 = none（不设置该字段） */
function AnimSelect(props: {
  value: string | undefined;
  options: readonly string[];
  onChange: (value: string | undefined) => void;
}) {
  return (
    <select
      className="input w-full py-0.5 text-xs"
      value={props.value ?? 'none'}
      onChange={(e) => props.onChange(e.target.value === 'none' ? undefined : e.target.value)}
    >
      {props.options.map((o) => (
        <option key={o} value={o}>
          {o === 'none' ? '（默认）' : o}
        </option>
      ))}
    </select>
  );
}

/** 素材文件选择器：从素材库按路径选择；当前值不在库中时保留显示 */
function AssetSelect(props: {
  value: string | undefined;
  assets: AssetRecord[];
  placeholder: string;
  onChange: (value: string | undefined) => void;
}) {
  const known = props.assets.some((a) => a.path === props.value);
  return (
    <select
      className="input min-w-0 flex-1 py-0.5 text-xs"
      value={props.value ?? ''}
      onChange={(e) => props.onChange(e.target.value || undefined)}
    >
      <option value="">{props.placeholder}</option>
      {props.value !== undefined && !known && <option value={props.value}>{props.value}（不在素材库）</option>}
      {props.assets.map((a) => (
        <option key={a.path} value={a.path}>
          {a.path}
        </option>
      ))}
    </select>
  );
}

/** 音频导入：本地文件 → data-url → 素材库 assets/audio/ */
function AudioImportButton() {
  const addAsset = useProjectStore((s) => s.addAsset);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const safe = file.name.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '') || `${genId('au')}.mp3`;
      void addAsset({ path: `assets/audio/${safe}`, mime: file.type || 'audio/mpeg', dataUrl: String(reader.result) });
    };
    reader.readAsDataURL(file);
  };

  return (
    <>
      <button className="btn-ghost shrink-0 px-1.5 py-0.5" title="导入音频到素材库" onClick={() => inputRef.current?.click()}>
        导入
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFile(file);
          e.target.value = '';
        }}
      />
    </>
  );
}
