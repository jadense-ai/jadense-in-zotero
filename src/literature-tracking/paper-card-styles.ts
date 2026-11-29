/** 结果条目唯一的样式归属；对应 Web PaperCard 的几何，以 Manager token 和字号缩放适配宿主。 */
export const paperCardStyles = `
.lt-list>div{display:grid;gap:16px;padding:0}
.lt-item{padding:24px;border:0;border-radius:16px;background:var(--jdx-subtle);overflow-wrap:anywhere}
.lt-item .lt-item-source{display:flex;align-items:center;gap:12px;color:var(--jdx-muted);font-size:calc(12px * var(--jdx-font-scale,1));line-height:1.3334}
.lt-item-source>span{min-width:0}
.lt-item .lt-score{margin-left:auto;flex-shrink:0;white-space:nowrap;line-height:inherit}
.lt-item .lt-score strong{font-size:inherit;font-weight:400;font-variant-numeric:tabular-nums}
.lt-item .lt-item-title{margin-top:12px}
.lt-item .lt-item-title h3{margin:0;font-size:calc(17px * var(--jdx-font-scale,1));font-weight:500;line-height:1.65}
.lt-item .lt-item-title button{display:block;max-width:100%;padding:0;border:0;border-radius:0;background:transparent;color:inherit;font:inherit;white-space:normal;text-align:left;overflow-wrap:anywhere}
.lt-item .lt-item-title button:hover{text-decoration:underline;text-underline-offset:3px}
.lt-item .lt-item-meta{margin:8px 0 0;font-size:calc(12px * var(--jdx-font-scale,1));line-height:1.625;color:var(--jdx-muted)}
.lt-item .lt-item-excerpt{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin:12px 0 0;color:var(--jdx-muted);font-size:calc(14px * var(--jdx-font-scale,1));line-height:1.5;white-space:normal}
.lt-item>.lt-actions{margin:16px 0 0;gap:8px}
.lt-item>.lt-actions>.lt-button,.lt-item .lt-menu-anchor>button{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:32px;padding:4px 10px;border:0;border-radius:999px;background:transparent;color:var(--jdx-text);font-size:calc(14px * var(--jdx-font-scale,1));font-weight:500;line-height:1.4286}
.lt-item>.lt-actions>.lt-button::before{width:16px;height:16px;flex:0 0 16px}
.lt-item>.lt-actions>.lt-paper-save{background:var(--jdx-surface)}
.lt-item>.lt-actions>.lt-button:hover,.lt-item .lt-menu-anchor>button:hover{background:color-mix(in srgb,var(--jdx-text) 8%,var(--jdx-subtle))}
.lt-item>.lt-actions>.lt-paper-save:hover{background:color-mix(in srgb,var(--jdx-surface) 80%,var(--jdx-subtle))}
.lt-item .lt-menu-anchor>button{width:36px;min-height:36px;padding:8px;border-radius:6px}
.lt-page .lt-action-menu .lt-button{justify-content:flex-start;gap:12px;font-size:calc(14px * var(--jdx-font-scale,1));line-height:1.4286}
.lt-item .lt-collapsible{margin:12px 0 0;border:0}
.lt-item>.lt-collapsible{border-top:1px solid var(--jdx-line)}
.lt-item .lt-collapsible>summary{width:fit-content;gap:6px;font-size:calc(13px * var(--jdx-font-scale,1));font-weight:500;color:var(--jdx-muted)}
.lt-item .lt-collapsible-body{margin:0;line-height:1.75;white-space:pre-wrap}
.lt-item .lt-access-status{margin:4px 0 12px}
.lt-item .lt-receipts{margin:12px 0 0;font-size:calc(12px * var(--jdx-font-scale,1));line-height:1.6}
.lt-item .lt-receipts:empty{display:none}
.lt-item .lt-receipts p{margin:4px 0 0;white-space:pre-wrap}
`
