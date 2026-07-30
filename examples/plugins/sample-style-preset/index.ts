/**
 * 示例风格预设插件入口。
 * style-preset 类型插件需导出（命名导出或 default 均可）一个 stylePreset 对象：
 * 宿主在文生图请求组装时把 promptSuffix / negativePrompt 拼进提示词。
 */
export const stylePreset = {
  id: 'watercolor-soft',
  name: '水彩手绘',
  promptSuffix: 'watercolor illustration, soft pastel colors, hand-painted texture, dreamy lighting',
  negativePrompt: 'photorealistic, 3d render, harsh shadows, oversaturated',
};

export default stylePreset;
