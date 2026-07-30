/**
 * 导出产物 index.html 渲染（纯字符串拼装，无 Node API，浏览器可用）。
 */
import type { CompiledStory } from '@avn-studio/player';

/** JSON 内联进 <script> 时防止 </script> 提前闭合 */
export function inlineJson(json: string): string {
  return json.replace(/<\//g, '<\\/');
}

export function escapeHtml(s: string): string {
  return s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
}

export function renderIndexHtml(story: CompiledStory): string {
  const title = story.manifest.title;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${escapeHtml(title)}</title>
<style>html,body{margin:0;height:100%;background:#000}#app{width:100%;height:100%}</style>
</head>
<body>
<div id="app"></div>
<script src="player.js"></script>
<script>
// 故事数据同时以 story.json 提供；此处内联以支持 file:// 双击直接游玩
window.__AVN_STORY__ = ${inlineJson(JSON.stringify(story))};
AVNPlayer.mount(document.getElementById('app'), window.__AVN_STORY__);
</script>
</body>
</html>
`;
}
