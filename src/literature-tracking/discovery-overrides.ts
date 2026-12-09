/** Web 页面比例映射到 Manager；原生日期、来源与收藏控件保留既有宿主生命周期。 */
export const discoveryOverrides = `
.lt-page{padding:0!important;overflow:hidden!important;display:flex;flex-direction:column;min-height:0;background:var(--jdx-background)}
.lt-discovery-header{display:flex;justify-content:space-between;align-items:center;min-height:48px;padding:0 24px;flex-shrink:0}
.lt-discovery-header .discovery-actions{margin-left:auto}
.lt-discovery-header .discovery-back{width:36px;height:36px;padding:8px;flex-shrink:0}
.lt-discovery-header .discovery-back::before{width:20px;height:20px;margin:0}
.lt-discovery-header .lt-button:not(.lt-primary),.discovery-empty-actions .lt-button:not(.lt-primary){border-color:transparent;background:transparent}
.lt-page .lt-button.jdx-icon-action{display:inline-flex;align-items:center;justify-content:center;gap:6px}
.discovery-empty-actions .lt-primary::before{order:1;transform:rotate(180deg)}
.lt-scroll{position:relative;flex:1;min-height:0;overflow-y:auto;scrollbar-gutter:stable;padding:16px 24px 32px;width:100%}
.lt-discovery-content{width:100%;max-width:832px;margin-inline:auto}
.lt-scroll:has(.discovery-home:not([hidden])){container:discovery-viewport / size;padding-block:0}
.lt-scroll h1,.lt-scroll h2,.lt-scroll h3,.lt-scroll p,.lt-scroll dl,.lt-scroll dd,.lt-scroll ul{margin:0}
/* 通用段落重置后恢复欢迎说明的横向居中，纵向间距继续由场景与矮窗规则负责。 */
.lt-scroll .discovery-empty-description{margin-inline:auto}
.lt-scroll ul{list-style:none;padding:0}.lt-scroll .lt-gate{margin:8px 0;background:transparent;border:0;padding:0;color:var(--jdx-muted)}
.lt-scroll .discovery-result-notice{margin:0 0 16px;color:var(--jdx-muted);line-height:1.6}
.lt-current{background:var(--jdx-surface);border-radius:16px}.lt-scroll .lt-grid{grid-template-columns:minmax(260px,340px) minmax(0,1fr)}
.lt-current h2{margin:0}.lt-current p{margin:0}.lt-current .discovery-current-footer button{margin-left:auto;padding:5px 8px;border:0;background:transparent}
.lt-scroll .lt-panel{border:0;border-radius:16px}.lt-scroll .lt-list{margin-top:0}





.lt-button:focus-visible,.lt-page summary:focus-visible,.lt-dialog summary:focus-visible{outline:2px solid var(--jdx-green);outline-offset:2px}
.lt-dialog{width:min(576px,calc(100vw - 32px));border-radius:8px}.lt-dialog h2{margin-bottom:6px}.lt-profile-description{margin:0 0 20px}
.lt-keyword-entry{display:flex;gap:8px;align-items:center}.lt-keyword-entry input{flex:1}.lt-keyword-add{flex:0 0 36px;font-size:20px;padding:0;height:36px}
.lt-keyword-help{font-weight:400;margin:0 0 8px}.lt-search-modes{border:0;padding:0;margin:16px 0;display:flex;flex-wrap:wrap;gap:16px}.lt-search-modes legend{font-weight:600;margin-bottom:8px}
.lt-search-mode{display:flex;gap:4px;align-items:center}.lt-search-mode label{display:flex;align-items:center;gap:8px}
.lt-dialog .lt-search-mode input[type=radio]{width:14px;height:14px;margin:0;accent-color:var(--jdx-green);padding:0}
.lt-dialog .lt-mode-help{appearance:none;display:inline-flex;align-items:center;justify-content:center;flex:0 0 1.54em;width:1.54em;height:1.54em;padding:0;border:0;border-radius:50%;background:transparent;color:var(--jdx-muted)}.lt-mode-help:hover{background:var(--jdx-subtle);color:var(--jdx-text)}.lt-mode-help svg{display:block;width:1.08em;height:1.08em;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.lt-mode-help:focus-visible{outline:2px solid var(--jdx-green);outline-offset:2px}
.lt-mode-card{position:fixed;z-index:1100;width:min(24em,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;padding:10px 12px;border:1px solid var(--jdx-line);border-radius:6px;background:var(--jdx-surface);color:var(--jdx-text);box-shadow:var(--jdx-popup-shadow,0 6px 20px #0002);font-size:.92em;line-height:1.65;overflow-wrap:anywhere}.lt-mode-card strong{display:block;font-weight:600}.lt-mode-card p{margin:6px 0 0}
.lt-switch{justify-content:space-between}.lt-switch input{margin:0}.lt-switch input:checked{background:var(--jdx-green)}
.lt-source-icon{background:var(--jdx-surface);color:var(--jdx-muted);border-radius:4px}.lt-source-chip{border:0;background:var(--jdx-subtle)}
.lt-source-popup,.lt-source-card,.lt-source-trigger{border-radius:6px}
.discovery-scene:not([data-motion-visible=true]) .discovery-paper-sheet{animation:none!important}
@container(max-width:690px){.lt-scroll .lt-grid{grid-template-columns:1fr}.lt-scroll{padding-inline:16px}.lt-current{padding:20px}.discovery-welcome-art{width:320px}}
/* Manager 按内容容器折叠动作，文字节点通过字号隐藏，保留 actionIcon 的可访问名称。 */
@container(max-width:690px){.lt-discovery-header .lt-button{font-size:0!important;flex:0 0 36px;width:36px;height:36px;padding:8px}.lt-discovery-header .lt-button::before{width:16px;height:16px;margin:0}}
`
