/** Web 发现前沿插画与布局映射到插件主题；局部控件继续复用 styles.ts。 */
export const discoveryStyles = `
/* 滚动区宽度归宿主适配；首屏预留完整历史标题，正文和条目使用同一阅读宽度。 */
.discovery-home { width:100%; }
.discovery-home-hero { min-height:calc(var(--discovery-viewport-height,100cqh) - var(--discovery-history-heading-height,5rem)); display:flex; align-items:center; }
.discovery-home-hero > .discovery-empty { opacity:var(--discovery-hero-opacity,1); transform:translateY(var(--discovery-hero-offset,0px)) scale(var(--discovery-hero-scale,1)); }
.discovery-home > .discovery-history { margin:0; padding-top:0; padding-bottom:2rem; min-height:100cqh; }
.discovery-home .discovery-history-heading { min-height:5rem; padding-block:1rem; margin-bottom:0; }
.discovery-home .discovery-history > :not(.discovery-history-heading) { opacity:var(--discovery-history-opacity,0); }
.discovery-empty { width:100%; max-width:640px; margin:auto; padding:1rem 0 2rem; text-align:center; }
.discovery-welcome-art { width:360px; max-width:100%; margin:0 auto .75rem; }
.discovery-welcome-art svg { display:block; width:100%; }
.discovery-empty h1 { font-size:clamp(22px,2.3vw,30px); font-weight:600; line-height:1.5; letter-spacing:-.025em; text-wrap:balance; }
.discovery-empty-description { max-width:390px; margin:1rem auto 0; font-size:14px; line-height:1.9; color:var(--jdx-muted); text-wrap:pretty; }
.discovery-empty-actions { display:flex; align-items:center; justify-content:center; gap:.5rem; flex-wrap:wrap; margin-top:1.75rem; }
.discovery-empty-actions button { gap:.65rem; }
.discovery-empty-note { font-size:12px; color:var(--jdx-muted); margin-top:.75rem; }
.discovery-empty-footer { display:flex; justify-content:center; gap:.75rem; flex-wrap:wrap; margin-top:.75rem; color:var(--jdx-muted); font-size:12px; }
/* 矮视窗压缩插画和纵向间距，保留主体操作；内容过长仍正常滚动。 */
@container discovery-viewport (height < 640px) {
  .discovery-home .discovery-empty { padding:1rem 0; }
  .discovery-home .discovery-welcome-art { width:clamp(150px,38cqh,280px); margin-bottom:.25rem; }
  .discovery-home .discovery-empty-description { margin-top:.5rem; }
  .discovery-home .discovery-interest-summary { margin-top:.75rem; }
  .discovery-home .discovery-empty-actions { margin-top:1.25rem; }
}
@media (prefers-reduced-motion:reduce) {
  .discovery-home-hero > .discovery-empty { opacity:1; transform:none; }
  .discovery-home .discovery-history > :not(.discovery-history-heading) { opacity:1; }
}
/* 目光领先、球体跟随并轻弹；浮动与眨眼错拍，避免左右机械匀速往返。 */
.discovery-welcome-sheet { fill:var(--jdx-surface); stroke:var(--jdx-muted); stroke-width:1.3; }
.discovery-welcome-fold { fill:none; stroke:var(--jdx-muted); stroke-width:1.3; }
.discovery-welcome-lines { fill:none; stroke:var(--jdx-muted); stroke-width:2.4; stroke-linecap:round; opacity:.4; }
.discovery-welcome-bob { animation:discovery-welcome-bob 4.6s ease-in-out infinite; }
.discovery-welcome-companion { transform-origin:64px 62px; animation:discovery-welcome-follow 8.4s cubic-bezier(.22,.68,.3,1) infinite; }
.discovery-welcome-eyes { transform:translateX(10px); animation:discovery-welcome-look 8.4s cubic-bezier(.22,.68,.3,1) infinite; }
.discovery-welcome-blink { transform-box:fill-box; transform-origin:center; animation:discovery-welcome-blink 7.3s ease-in-out infinite; }
.discovery-welcome-paper { transform-box:fill-box; transform-origin:center; animation:discovery-welcome-paper 5.8s ease-in-out infinite; }
.discovery-welcome-paper-right { animation-duration:6.6s; animation-delay:-2.4s; }
.discovery-welcome-star { animation:discovery-welcome-star 7.8s ease-in-out infinite; }
.discovery-welcome-star-gold { animation-duration:9.2s; animation-delay:-3.1s; }
.discovery-welcome-art svg:not([data-motion-visible="true"]) * { animation-play-state:paused!important; }
@keyframes discovery-welcome-look {
  0%,9%,90%,100% { transform:translate(10px,0); }
  16% { transform:translate(-2px,4px); }
  21% { transform:translate(0,3px); }
  28% { transform:translate(1px,2px); }
  36% { transform:translate(12px,-1px); }
  41%,48% { transform:translate(10px,0); }
  55% { transform:translate(24px,-4px); }
  60% { transform:translate(22px,-3px); }
  69% { transform:translate(21px,-2px); }
  81% { transform:translate(8px,1px); }
}
@keyframes discovery-welcome-bob {
  0%,100% { transform:translateY(1px); }
  50% { transform:translateY(-3px); }
}
@keyframes discovery-welcome-follow {
  0%,12%,44%,51%,93%,100% { transform:translate(0,0) scale(1); }
  20% { transform:translate(-3px,2px) scale(1.015,.985); }
  27% { transform:translate(-2px,0) scale(.995,1.005); }
  38% { transform:translate(1px,-1px) scale(.99,1.01); }
  59% { transform:translate(3px,-2px) scale(.985,1.015); }
  70% { transform:translate(2px,-1px) scale(1.005,.995); }
  85% { transform:translate(-1px,1px) scale(1.01,.99); }
}
@keyframes discovery-welcome-blink {
  0%,43%,47%,100% { transform:scaleY(1); }
  44.5%,45.5% { transform:scaleY(.08); }
}
@keyframes discovery-welcome-paper {
  0%,100% { transform:translate(0,5px) rotate(-1.5deg); }
  25% { transform:translate(3px,0) rotate(.5deg); }
  50% { transform:translate(0,-7px) rotate(1.5deg); }
  75% { transform:translate(-3px,-1px) rotate(-.5deg); }
}
@keyframes discovery-welcome-star {
  0%,100% { transform:translateY(1px); opacity:.7; }
  50% { transform:translateY(-3px); opacity:1; }
}
@media (prefers-reduced-motion:reduce) {
  .discovery-welcome-art * { animation:none!important; }
}
.discovery-interest-summary { display:flex; justify-content:center; flex-wrap:wrap; gap:.5rem; margin:1.25rem auto 0; max-width:460px; }
.discovery-interest-summary span { padding:.3rem .7rem; border:1px solid var(--jdx-line); border-radius:999px; font-size:12px; overflow-wrap:anywhere; max-width:100%; }
.discovery-actions { display:flex; align-items:center; gap:.35rem; }
.discovery-actions button { gap:.4rem; white-space:nowrap; flex-shrink:0; }
.discovery-status { margin: .4rem 0 .6rem; color:var(--jdx-muted); font-size:12px; }
.discovery-status summary { display:flex; align-items:center; gap:.6rem; cursor:pointer; list-style:none; min-height:32px; }
.discovery-status summary::-webkit-details-marker { display:none; }
.discovery-live-dot,.discovery-still-dot { width:5px; height:5px; border-radius:50%; background:var(--jdx-green); }
.discovery-still-dot { background:var(--jdx-muted); }
/* SVG 不参与 Grid 行高计算；行高由题录决定，两侧等高，插画完整保留比例。 */
.discovery-landscape { position:relative; min-width:0; min-height:260px; border-radius:16px; background:color-mix(in srgb,var(--jdx-green) 3%,var(--jdx-background)); }
.discovery-scene { position:absolute; inset:0; width:100%; height:100%; color:var(--jdx-muted); overflow:hidden; }
.discovery-paper { fill:var(--jdx-surface); stroke:currentColor; stroke-width:1.2; }
.discovery-paper-fold { fill:color-mix(in srgb,var(--jdx-green) 12%,var(--jdx-surface)); stroke:currentColor; stroke-width:1.2; }
.discovery-paper-heading { fill:none; stroke:currentColor; stroke-width:3.5; stroke-linecap:round; opacity:.6; }
.discovery-paper-lines { fill:none; stroke:currentColor; stroke-width:2.5; stroke-linecap:round; opacity:.3; }
.discovery-laser { opacity:0; }
.discovery-scan-line { stroke:var(--jdx-green); stroke-width:1.5; opacity:.65; }
.lt-current { display:flex; flex-direction:column; align-items:stretch; gap:1rem; min-width:0; padding:1.5rem; border:1px solid var(--jdx-line); }
.lt-current h2 { font-size:calc(18px * var(--jdx-font-scale,1)); line-height:1.6; font-weight:600; letter-spacing:-.015em; overflow-wrap:anywhere; }
.discovery-current-heading { display:flex; justify-content:space-between; gap:1rem; color:var(--jdx-muted); font-size:calc(12px * var(--jdx-font-scale,1)); }
.discovery-current-authors { display:flex; align-items:baseline; gap:.75rem; color:var(--jdx-muted); font-size:calc(13px * var(--jdx-font-scale,1)); line-height:1.7; overflow-wrap:anywhere; }
.discovery-current-authors > span { flex-shrink:0; color:var(--jdx-muted); font-size:calc(12px * var(--jdx-font-scale,1)); }
.discovery-current-metadata { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:.75rem 1.5rem; font-size:calc(12px * var(--jdx-font-scale,1)); line-height:1.7; }
.discovery-current-metadata dt { color:var(--jdx-muted); margin-bottom:.15rem; }
.discovery-current-metadata dd { color:var(--jdx-muted); overflow-wrap:anywhere; }
.discovery-current-venue { grid-column:1 / -1; }
.discovery-current-footer { display:flex; align-items:center; flex-wrap:wrap; gap:.5rem 1rem; }
.discovery-decision-label { display:flex; align-items:center; gap:.45rem; font-size:calc(13px * var(--jdx-font-scale,1)); font-weight:500; }
.discovery-decision-label[data-decision="accepted"] { color:var(--jdx-green-deep); }
.discovery-decision-label[data-decision="failed"] { color:var(--jdx-red); }
.discovery-review-state { color:var(--jdx-muted); font-size:calc(12px * var(--jdx-font-scale,1)); }
.discovery-current-score { color:var(--jdx-muted); font-size:calc(12px * var(--jdx-font-scale,1)); }
.discovery-current-score strong { color:var(--jdx-text); font-size:calc(15px * var(--jdx-font-scale,1)); font-weight:600; }
.discovery-current-link { margin-left:auto; margin-right:-.5rem; }
.lt-current-waiting { min-height:260px; justify-content:center; align-items:center; text-align:center; }
.lt-current-waiting h2 { font-size:calc(16px * var(--jdx-font-scale,1)); }
.lt-current-waiting p { max-width:36ch; color:var(--jdx-muted); font-size:calc(13px * var(--jdx-font-scale,1)); line-height:1.8; }
.discovery-current-hint { color:var(--jdx-muted); font-size:calc(12px * var(--jdx-font-scale,1)); }
.discovery-history { width:100%; margin:.5rem auto 0; padding-top:1.25rem; border-top:1px solid var(--jdx-line); }
.discovery-history-heading { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:.75rem; margin-bottom:.75rem; }
.discovery-history-heading h2 { display:flex; align-items:center; gap:.6rem; font-size:calc(14px * var(--jdx-font-scale,1)); font-weight:500; }
.discovery-history-heading > span { color:var(--jdx-muted); font-size:calc(12px * var(--jdx-font-scale,1)); }
.discovery-history li + li { border-top:1px solid var(--jdx-line); }
.discovery-history li button { display:flex; align-items:center; gap:.85rem; width:100%; padding:.85rem .5rem; border:0; border-radius:6px; background:transparent; box-shadow:none; cursor:pointer; text-align:left; }
.discovery-history li button:hover { background:var(--jdx-subtle); }
.discovery-history li button:focus-visible { outline:2px solid var(--jdx-green); outline-offset:2px; }
.discovery-history-entry { display:flex; align-items:baseline; flex-wrap:wrap; gap:.35rem 1rem; flex:1; min-width:0; font-size:calc(13px * var(--jdx-font-scale,1)); }
.discovery-history-entry > span, .discovery-history-status { color:var(--jdx-muted); font-size:calc(12px * var(--jdx-font-scale,1)); }
.discovery-history-status { flex-shrink:0; }
.discovery-history li button > svg { flex-shrink:0; color:var(--jdx-muted); }
.discovery-history-placeholder { padding:1rem .5rem; color:var(--jdx-muted); font-size:13px; }
.radar-paper { padding:1.4rem 0; border-bottom:1px solid var(--jdx-line); }
.radar-paper:last-child { border-bottom:0; }
.radar-paper h3 { font-size:15px; line-height:1.65; }
.radar-paper:has(input:checked) { background:color-mix(in srgb,var(--jdx-green) 4%,transparent); }
.radar-collapsible { margin-top:.5rem; }
.radar-collapsible summary { width:fit-content; gap:.4rem; font-size:12px; }
.radar-collapsible p { max-width:80ch; }
.discovery-scene[data-running="true"] .discovery-paper-sheet { animation:discovery-paper-enter 360ms cubic-bezier(.2,.65,.3,1) both; }
.discovery-scene[data-running="true"] .discovery-paper-sheet[data-entry="replace"] { animation-name:discovery-paper-replace; }
.discovery-scene[data-scanning="true"] .discovery-laser { animation:discovery-laser-on 120ms 360ms both; }
.discovery-scene[data-scanning="true"] .discovery-scan-line { animation:discovery-scan 1800ms 360ms ease-in-out infinite alternate; }
.discovery-companion { transform-origin:160px 160px; }
.discovery-eyes { transform-box:fill-box; transform-origin:center; }
.discovery-accent { transform-box:fill-box; transform-origin:center; }
.discovery-scene[data-running="true"] .discovery-accent { animation:discovery-accent-float 5200ms ease-in-out infinite; }
.discovery-scene[data-running="true"] .discovery-accent-sway { animation-name:discovery-accent-sway; }
.discovery-scene[data-running="true"] .discovery-accent-star { animation-name:discovery-accent-star; }
.discovery-scene[data-running="true"] .discovery-accent:nth-child(3n + 2) { animation-delay:-1733ms; }
.discovery-scene[data-running="true"] .discovery-accent:nth-child(3n) { animation-delay:-3466ms; }
.discovery-scene[data-running="true"] .discovery-companion { animation:discovery-companion-float 5200ms ease-in-out infinite; }
.discovery-scene[data-running="true"] .discovery-eyes { animation:discovery-blink 5200ms linear infinite; }
.discovery-scene:not([data-motion-visible="true"]) * { animation-play-state:paused!important; }
@keyframes discovery-companion-float { 0%,100% { transform:translateY(0) scale(1); } 10%,90% { transform:translateY(-.5px) scale(.988,1.012); } 50% { transform:translateY(-5px) scale(1.02,.988); } }
@keyframes discovery-blink { 0%,94%,100% { transform:scaleY(1); } 96%,97% { transform:scaleY(.08); } }
@keyframes discovery-accent-float { 0%,100% { transform:translateY(0); } 50% { transform:translateY(-7px); } }
@keyframes discovery-accent-sway { 0%,100% { transform:translateY(2px) rotate(-12deg); } 50% { transform:translateY(-4px) rotate(12deg); } }
@keyframes discovery-accent-star { 0%,100% { transform:rotate(-18deg) scale(.9); opacity:.75; } 50% { transform:rotate(18deg) scale(1.12); opacity:1; } }
@keyframes discovery-paper-enter { from { transform:translateY(-240px); } to { transform:translateY(0); } }
@keyframes discovery-paper-replace { 0% { transform:translateY(0); opacity:1; } 38% { transform:translateY(240px); opacity:0; } 39% { transform:translateY(-240px); opacity:0; } 40% { opacity:1; } 100% { transform:translateY(0); opacity:1; } }
@keyframes discovery-laser-on { from { opacity:0; } to { opacity:1; } }
@keyframes discovery-scan { from { transform:translateY(0); } to { transform:translateY(66px); } }
@media (max-width:767px) {
 .lt-current { min-height:0; padding:1.25rem; }
 .discovery-landscape { min-height:220px; }
 .discovery-welcome-art { width:320px; }
 .discovery-empty h1 { font-size:22px; }
 .discovery-history li button { gap:.5rem; }
 .discovery-history-entry { flex-direction:column; }
}
@media (prefers-reduced-motion:reduce) { .discovery-scene * { animation:none!important; } }

`
