export const base = `
:root {
  color-scheme: light dark;
  --ui-bg: #f9fafc; --ui-surface: #eef2f7; --ui-border: #c9d2df;
  --ui-text: #182637; --ui-muted: #546477; --ui-accent: #2155a1; --ui-on-accent: #f9fbff;
  --ui-ok: #216447; --ui-warn: #8b4b18; --ui-danger: #a12e39;
  --ui-font: system-ui, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  --ui-heading: Charter, Georgia, 'Songti SC', 'Noto Serif CJK SC', serif;
  --ui-mono: ui-monospace, 'SFMono-Regular', Consolas, monospace;
  font: 100%/1.55 var(--ui-font); font-variant-numeric: tabular-nums;
  color: var(--ui-text); background: var(--ui-bg);
  caret-color: var(--ui-accent); accent-color: var(--ui-accent);
  scrollbar-color: var(--ui-muted) var(--ui-bg);
}
@media(prefers-color-scheme:dark) {
  :root {
    --ui-bg: #151c25; --ui-surface: #202c3b; --ui-border: #415064;
    --ui-text: #e6edf7; --ui-muted: #afbed1; --ui-accent: #a4c8ff; --ui-on-accent: #142438;
    --ui-ok: #88d5b3; --ui-warn: #f1bc88; --ui-danger: #ffadb4;
  }
}
* { box-sizing: border-box; min-width: 0 }
body { margin: 0; overflow-wrap: anywhere }
::selection { background: var(--ui-accent); color: var(--ui-on-accent) }
:focus { outline: none }
:root:not([data-quiet-focus]) :focus-visible { box-shadow: inset 0 -2px var(--ui-accent) }
@media (forced-colors:active) {
  :root:not([data-quiet-focus]) :focus-visible { outline: 2px solid Highlight; outline-offset: -2px }
}
a { color: var(--ui-accent); text-underline-offset: .18em }
code, pre { font: .9em/1.6 var(--ui-mono); white-space: pre-wrap }
code { background: var(--ui-surface); padding: .1em .25em; border-radius: .2rem }
h1,h2,h3,p,dl,dd,pre { margin: 0 }
p { text-wrap: pretty }
h1,h2,h3 { line-height: 1.3; text-wrap: balance }
h1 { font: bold 2.375rem/1.25 var(--ui-heading); letter-spacing: -.02em }
h2 { font-size: 1.25rem }
h3 { font-size: 1.125rem }
summary { color: var(--ui-muted); font: 500 .9375rem/1.5 var(--ui-font); padding: .7rem 0; cursor: pointer }
summary:hover, details[open] > summary { color: var(--ui-accent) }
.ui-badge { display: inline-block; padding: .13rem .5rem; border-radius: .25rem; font: 600 .8125rem/1.5 var(--ui-font);
  color: var(--ui-muted); background: color-mix(in srgb, currentColor 9%, var(--ui-bg)) }
.ui-btn, .ui-control { font: 1rem/1.45 var(--ui-font); border-radius: .375rem; padding: .62rem 1rem; min-height: 44px }
.ui-control { width: 100%; color: inherit; background: var(--ui-bg); border: 1px solid var(--ui-muted) }
.ui-control:enabled:hover { border-color: var(--ui-accent) }
.ui-control::placeholder { color: var(--ui-muted) }
.ui-btn { font-weight: 600; cursor: pointer; color: var(--ui-on-accent); background: var(--ui-accent); border: 1px solid transparent }
.ui-btn.secondary, :is(button,.ui-btn):is([aria-pressed="false"],[aria-selected="false"],[data-active="false"]) {
  color: var(--ui-text); background: transparent; border: 1px solid var(--ui-border); font-weight: 500
}
.ui-btn.secondary { color: var(--ui-accent); font-weight: 600 }
:is(button,.ui-btn):is([aria-pressed="true"],[aria-selected="true"],[data-active="true"]) {
  color: var(--ui-on-accent); background: var(--ui-accent); border: 1px solid var(--ui-accent); font-weight: 650
}
.ui-btn:enabled:hover { background: color-mix(in srgb, var(--ui-accent) 85%, var(--ui-text)) }
:is(.ui-btn.secondary,button[aria-pressed="false"],.ui-btn[aria-pressed="false"],button[aria-selected="false"],.ui-btn[aria-selected="false"],button[data-active="false"],.ui-btn[data-active="false"]):enabled:hover {
  color: var(--ui-accent); background: var(--ui-surface); border-color: currentColor
}
.ui-btn:enabled:active { opacity: .8 }
:disabled { opacity: .65; cursor: not-allowed }
@media (max-width: 36rem) { h1 { font-size: 1.875rem } }
`;

export const sandbox =
  base +
  `
:root {color-scheme:light; --ui-bg:#fff; --ui-surface:#fafafa; --ui-border:#e8e8e8; --ui-text:#171717; --ui-muted:#666; --ui-accent:#171717; --ui-on-accent:white; --ui-heading:var(--ui-font); font-size:14px}
body { display: flow-root; padding: 4px; font-size: 1rem; line-height: 1.55 }
article, .ui-prose { line-height: 1.72 }
:is(body,article,section,.ui-prose,.ui-evidence) > :where(p,ul,ol,blockquote,pre,table,fieldset,div,details,section,article) + * { margin-block-start: 1em }
:where(body,article,.ui-prose,section) > label { display: block; font-weight: 500 }
:where(body,article,.ui-prose,section) > :is(h2,h3):not(:first-child) { margin-top: 1.6em }
h2,h3 { margin-bottom: .5em }
h2 { font-size: 1.375rem }
h3 { font-size: 1.1875rem }
.ui-lede { font-size: 1.25rem; font-weight: 500; line-height: 1.72; color: var(--ui-text) }
ul,ol { padding-inline-start: 1.45em; margin-block-end: 0 }
li + li { margin-top: .4em }
blockquote { margin-inline: 1.25em; color: var(--ui-muted); font-family: var(--ui-heading) }
hr { border: 0; border-top: 1px solid var(--ui-border); margin: 2rem 0 }
pre { background: var(--ui-surface); padding: .875rem; overflow: auto }
img,svg,video,canvas { max-width: 100%; height: auto }
.ui-wide { max-width: 100%; overflow-x: auto }
.ui-wide :is(th,td) { min-width: 6rem }
.ui-wide .ui-table :is(th,td):only-child { min-width: 0 }
legend, input, select, textarea, button { max-width: 100%; overflow-wrap: anywhere; white-space: normal }
.ui-choice > span { flex: 1 1 10rem }
.ui-evidence { margin-top: 1.75rem; color: var(--ui-muted); font-size: .9375rem; border-top: 1px solid var(--ui-border) }
.ui-evidence > summary + * { margin-top: .25rem }
.ui-stack,.ui-grid { display: grid; gap: 1rem }
:is(.ui-stack,.ui-grid) > * { margin-block: 0 }
.ui-grid { grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr)) }
.ui-card,.ui-callout { background: var(--ui-surface); padding: 1rem 1.25rem; border-radius: .75rem }
.ui-callout { color: var(--ui-accent) }
.ui-kpi { font-size: 1.375rem; font-weight: 650 }
.ui-stat-row { display: flex; flex-wrap: wrap; gap: .5rem 1.5rem; color: var(--ui-accent); font-size: 1rem; font-weight: 600 }
.ui-stat-row > * { display: inline-flex; align-items: baseline; gap: .45rem }
.ui-stat-row span { color: var(--ui-muted); font-weight: 450 }
.ui-table { width: 100%; border-collapse: collapse; font-size: 1rem; text-align: start }
.ui-table :is(th,td) { padding: .65rem .5rem; border-bottom: 1px solid var(--ui-border); text-align: inherit; vertical-align: top }
.ui-table th { background: var(--ui-surface) }
.ui-options { padding: 0; margin-inline: 0; border: 0; display: grid; gap: .5rem }
.ui-options legend { font-weight: 600; padding: 0 0 .6rem }
label.ui-control { display: grid; gap: .35rem; padding: .75rem 1rem; background: var(--ui-surface); border-color: var(--ui-border) }
.ui-choice { display: flex; align-items: center; gap: .8rem; padding: .75rem 1rem; border: 1px solid var(--ui-border);
  border-radius: .375rem; min-height: 44px; font-size: 1rem; cursor: pointer }
.ui-choice:hover { background: var(--ui-surface) }
.ui-choice:is(.is-selected,:has(:checked)) {
  color: var(--ui-text); background: color-mix(in srgb, var(--ui-accent) 13%, var(--ui-bg));
  border: 2px solid var(--ui-accent); padding: calc(.75rem - 1px) calc(1rem - 1px)
}
.ui-choice:has(:disabled) { cursor: not-allowed; color: var(--ui-muted) }
input[type=range] { width: 100%; min-height: 44px; margin: 0; padding: 0; cursor: pointer }
input:is([type=checkbox],[type=radio]) { flex: none; width: 1.2rem; height: 1.2rem; margin: 0; vertical-align: middle }
@media (max-width: 36rem) { body { font-size: 1.0625rem } .ui-lede { font-size: 1.1875rem } }
`;

export const host =
  base +
  `
body { max-width: 80rem; margin: auto; padding: 0 clamp(1.25rem,3.6vw,3rem) 4rem }
.masthead, .byline, .headline, .actions, .links, .tabs, .crumbs, .paging, #filter, .scope {
  display: flex; align-items: center; flex-wrap: wrap; gap: .5rem 1rem
}
.masthead { border-bottom: 1px solid var(--ui-text); padding: 1.25rem 0; font-weight: 650 }
.masthead a { color: inherit; text-decoration: none; font: bold 1.5rem var(--ui-heading) }
#live, time { margin-left: auto; font-size: .875rem; color: var(--ui-muted); font-weight: 400 }
#notice:not(:empty) { padding: .75rem; color: var(--ui-danger) }
#workspace,.layout { display: grid; grid-template-columns: minmax(14rem, 22%) minmax(0,1fr); gap: clamp(2rem,4vw,4rem); padding-top: 2rem }
.rail { align-self: start; position: sticky; top: 1rem; max-height: calc(100dvh - 2rem); overflow-y: auto; padding: .25rem .5rem .5rem .25rem }
.rail .headline time { margin-left: 0; font-size: .8125rem }
.rail .return { display: inline-block; padding-bottom: .75rem; font-weight: 600 }
nav a, .quiet, .links a { display: inline-flex; align-items: center; gap: .4rem; min-height: 44px; text-decoration: none; font: 550 .9375rem/1.5 var(--ui-font) }
a:hover,.quiet:hover { text-decoration: underline; text-underline-offset: .22em }
.projects { display: grid; gap: .25rem }
.projects a { justify-content: space-between; color: var(--ui-text); padding: .55rem .75rem; border-radius: .375rem }
.projects small,.fold summary small { display: block; font-weight: 400; color: var(--ui-muted) }
.projects a:is(:hover,[aria-current]) { background: var(--ui-surface); color: var(--ui-accent) }
.projects a[aria-current] { font-weight: 700 }
.projects a:first-child { border-bottom: 1px solid var(--ui-border); margin-bottom: .4rem }
.counts,.key { display: inline-flex; gap: .6rem; align-items: center; flex-shrink: 0 }
.key { margin: 1rem .75rem; color: var(--ui-muted); font-size: .8125rem; flex-wrap: wrap }
.pending,.need_you { color: var(--ui-danger) }
.unread,.working { color: var(--ui-accent) }
.done { color: var(--ui-ok) }
:is(.key,.counts) span::before { content:''; display:inline-block; width:.45rem; height:.45rem; margin-right:.3rem; background:currentColor; vertical-align:.12em; border-radius:50% }
.headline { align-items: baseline; justify-content: space-between }
.headline h3 { flex: 1 1 65% }
.headline h3 a { text-decoration: none; color: inherit }
.headline h3 a:hover, :root:not([data-quiet-focus]) .headline h3 a:focus-visible { color: var(--ui-accent); text-decoration: underline; text-underline-offset: .2em }
.tabs,.crumbs { border-bottom: 1px solid var(--ui-border); margin: .75rem 0 1.25rem; gap: .2rem 1.35rem; font-size: .9375rem }
.tabs a { color: var(--ui-muted); border-bottom: 2px solid transparent }
.tabs a[aria-current] { color: var(--ui-accent); border-color: currentColor }
.crumbs { margin-top: 0; padding-bottom: .5rem }
#filter { margin: 1rem 0; gap: .5rem }
#filter input { flex: 1 1 9rem; width: auto }
.digest h2 { font-size: 1.0625rem; margin: 2rem 0 0; padding-bottom: .75rem; border-bottom: 1px solid var(--ui-border) }
.digest h2 span { color: var(--ui-muted); margin-left: .35rem; font-weight: 400 }
.empty,.scope { margin: 1rem 0; color: var(--ui-muted) }
.row { padding: 1.25rem 0; border-bottom: 1px solid var(--ui-border) }
.row .headline h3 { font: bold 1.5rem/1.35 var(--ui-heading) }
.byline { font-size: .875rem; color: var(--ui-muted); gap: .25rem .8rem; margin-top: .75rem }
.byline strong { color: var(--ui-text) }
.excerpt { margin-top: .45rem; line-height: 1.7 }
.excerpt summary { font: inherit; color: inherit; padding: 0 }
.excerpt[open] summary { font-size: 0 }
.excerpt[open] summary span { display: none }
.excerpt[open] summary::after { content: "Show less"; font-size: .875rem; color: var(--ui-accent) }
.excerpt summary span { color: var(--ui-accent); font-weight: 550; font-size: .875rem }
.origin { display: inline-block; margin-right: 1rem; color: var(--ui-muted); max-width: 100%; font-size: .875rem }
.origin summary,.quiet { font-size: .875rem }
.quiet { background: transparent; border: 0; padding: 0; color: var(--ui-accent); cursor: pointer }
.links,.paging { justify-content: space-between }
.paging { margin-top: 1rem }
.roadmap { padding: .75rem 0; font-size: .9375rem; line-height: 1.6 }
.roadmap .headline { font-size: .875rem }
.roadmap h3 { font: bold 1.375rem/1.4 var(--ui-heading); margin: .55rem 0 }
.roadmap p,.receipt p { margin: .5rem 0; white-space: pre-wrap }
.roadmap .background { color: var(--ui-muted) }
.roadmap h4 { margin: 1rem 0 .25rem }
.roadmap ul { padding-left: 1.3rem; margin: .25rem 0 }
.steps { list-style: none; padding: 0; margin: 1rem 0 }
.steps li { padding: .65rem 0; border-top: 1px solid var(--ui-border); display: grid; gap: .1rem; color: var(--ui-text) }
.steps span { font-size: .8125rem; font-weight: 550; color: var(--ui-muted) }
.steps .done span { color: var(--ui-ok) }
.steps .working,.steps .need_you { font-weight: 650 }
.steps .working span { color: var(--ui-accent) }
.steps .need_you span { color: var(--ui-danger) }
.memo h1 { margin-block: 1.5rem 1rem }
.card-links { display: grid; gap: .65rem; margin-bottom: 1.25rem; padding: .8rem .95rem; border: 1px solid var(--ui-border); border-radius: .6rem; background: var(--ui-surface) }
.card-link-group { display: grid; gap: .35rem }
.card-link-group-name { font-size: .75rem; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; color: var(--ui-muted) }
.card-link-list { display: flex; flex-wrap: wrap; gap: .45rem .6rem }
.card-link { display: inline-flex; flex-direction: column; justify-content: center; gap: .1rem; min-height: 40px; padding: .4rem .75rem; border: 1px solid var(--ui-border); border-radius: .45rem; background: var(--ui-bg); color: var(--ui-text); text-decoration: none; line-height: 1.35 }
.card-link:hover { border-color: var(--ui-accent); color: var(--ui-accent); text-decoration: none }
.card-link-label { font-size: .9rem; font-weight: 600 }
.card-link small { font-size: .78rem; font-weight: 400; color: var(--ui-muted) }
iframe { display: block; width: calc(100% + 12px); margin-inline: -6px; height: 18rem; border: 0 }
.receipt { padding-block: 1rem; border-block: 1px solid var(--ui-border); margin-top: 1.25rem }
.source { font-size: .9375rem; color: var(--ui-muted) }
.source h2 { font-size: 1rem; margin: 1.25rem 0 .5rem }
.source p { white-space: pre-wrap; line-height: 1.72 }
dl { display: grid; grid-template-columns: fit-content(42%) minmax(0,1fr); gap: .4rem 1.25rem }
dt { color: var(--ui-muted) }
footer { margin-top: 1rem; padding-top: 1.5rem; border-top: 1px solid var(--ui-border) }
#preview { margin: 1rem 0; font-weight: 550 }
#preview:empty::before { content: 'No choices yet.'; color: var(--ui-muted); grid-column: 1 / -1 }
#raw pre { max-height: 20rem; overflow: auto; background: var(--ui-surface); padding: .75rem }
footer label { display: block; margin-top: 1.25rem; font-size: .9375rem }
textarea { margin: .5rem 0 1rem; resize: vertical; display: block }
#feedback { color: var(--ui-ok); font-weight: 600 }
#feedback:not(:empty) { margin-bottom: .5rem }
#feedback.error { color: var(--ui-danger) }
@media (prefers-reduced-motion:no-preference) { iframe[data-sized] { transition: height 160ms cubic-bezier(.16,1,.3,1) } }
@media (min-width: 52rem) {
  .fold > summary { display: none }
}
@media (max-width: 51.999rem) {
  #workspace,.layout { grid-template-columns: minmax(0,1fr); gap: 1rem; padding-top: .25rem }
  .rail { position: static; max-height: none; width: 100%; border-bottom: 1px solid var(--ui-border); padding: .25rem 0 }
  .rail .return { padding: .25rem 0 }
  .fold summary { color: var(--ui-text); font-weight: 650 }
  .fold .counts { margin-left: 1rem }
  .masthead { padding: .875rem 0 }
  .tabs,.crumbs { gap: .25rem 1rem }
  .row .headline h3 { font-size: 1.3125rem }
  .memo h1 { margin-block: 1rem }
  .actions { gap: .5rem }
}
`;
