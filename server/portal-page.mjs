// The owner page's HTML (Phase 6): one self-contained page, rendered in the browser from /o/<token>/data.
// A top bar, a greeting, and six views (Home, Pets, Appointments, Prescriptions, Requests, My details): tabs on wide
// screens; on phones a bottom bar with five of them and My details in the top bar. Same colours, five text sizes and
// species photographs as the app (src/styles.css, src/lib/animals.ts); details in a row go through meta(), never "·".
// Everything from the records is added as text nodes, never parsed as HTML. Text comes from src/i18n.
const TZ = 'Africa/Cairo';

import { OWNER_ICON, PET_ICON } from './favicons.mjs';

export function pageHtml({ nonce, text, found, credits }) {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#152122" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="/icon-192.png">
<title>Animal Care Clinic</title>
<link rel="icon" type="image/svg+xml" href="${OWNER_ICON}">
<style nonce="${nonce}">
@font-face { font-family: 'Plex Arabic'; font-weight: 400; font-display: swap; src: url(/o-font/arabic-400.woff2) format('woff2'); unicode-range: U+0600-06FF, U+0750-077F, U+0870-088E, U+0890-0891, U+0898-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC; }
@font-face { font-family: 'Plex Arabic'; font-weight: 600; font-display: swap; src: url(/o-font/arabic-600.woff2) format('woff2'); unicode-range: U+0600-06FF, U+0750-077F, U+0870-088E, U+0890-0891, U+0898-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC; }
@font-face { font-family: 'Plex Arabic'; font-weight: 400; font-display: swap; src: url(/o-font/latin-400.woff2) format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'Plex Arabic'; font-weight: 600; font-display: swap; src: url(/o-font/latin-600.woff2) format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
:root {
  --bg: #eef3f3; --card: #ffffff; --well: #f5f8f8; --ink: #14262a; --ink-2: #4a5d61; --ink-3: #607276; --rule: #dde6e6; --rule-2: #c3d0d1;
  --accent: #2e6f73; --accent-2: #1f5558; --accent-soft: #e0eeee; --on-accent: #ffffff; --photo: #dfeceb;
  --ok: #1c7450; --ok-soft: #e0f1e9; --warn: #835500; --warn-soft: #faf0da; --bad: #b01c4b; --bad-soft: #fae7ed;
  --t-s: 13px; --t-m: 15px; --t-l: 17px; --t-xl: 22px; --t-2xl: 28px;
  --r: 6px; --r-l: 10px; --shadow: 0 1px 2px rgb(20 50 54 / .08), 0 10px 28px rgb(20 50 54 / .14);
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0e1718; --card: #152122; --well: #1b2a2b; --ink: #e6eeee; --ink-2: #a9b9ba; --ink-3: #8a9c9d; --rule: #243536; --rule-2: #3a4e50;
    --accent: #6cc3c4; --accent-2: #173f42; --accent-soft: #1b3536; --on-accent: #061414; --photo: #24393b;
    --ok: #6cc99b; --ok-soft: #16332a; --warn: #e5b566; --warn-soft: #332a17; --bad: #f28ba8; --bad-soft: #3a1c27;
    --shadow: 0 1px 2px rgb(0 8 9 / .5), 0 12px 32px rgb(0 8 9 / .55); color-scheme: dark;
  }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-padding-top: 120px; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 400 var(--t-m)/1.55 'Plex Arabic', system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif; -webkit-tap-highlight-color: transparent; overflow-wrap: anywhere; }
h1, h2, h3, p, ul, dl, dd { margin: 0; }
ul { padding: 0; list-style: none; }
h1, h2, h3 { font-weight: 600; line-height: 1.3; }
h1 { font-size: var(--t-xl); }
h2 { font-size: var(--t-l); }
b { font-weight: 600; }
button, textarea { font: inherit; color: inherit; }
a { color: var(--accent); }
svg.i { width: 18px; height: 18px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
[dir="rtl"] svg.flip { transform: scaleX(-1); }
.wrap { width: 100%; max-width: 920px; margin: 0 auto; padding: 0 16px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.muted { color: var(--ink-3); }
.small { font-size: var(--t-s); }
.ltr { direction: ltr; unicode-bidi: isolate; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* top bar */
.topbar { position: sticky; top: 0; z-index: 20; background: var(--card); border-bottom: 1px solid var(--rule); padding-top: env(safe-area-inset-top); }
.topbar .wrap { display: flex; align-items: center; gap: 8px; min-height: 60px; }
.brand { display: flex; align-items: center; gap: 14px; min-width: 0; flex: 1; }
.brand img { height: 40px; width: auto; max-width: 150px; object-fit: contain; }
.brand span { color: var(--ink-3); font-size: var(--t-s); padding-inline-start: 14px; border-inline-start: 1px solid var(--rule); }
@media (prefers-color-scheme: dark) { .brand img { background: #fff; padding: 3px 6px; border-radius: var(--r); } }
.status.off { color: var(--warn); font-size: var(--t-s); font-weight: 600; }

/* buttons: one filled button per group, the rest outlined */
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 8px 16px; border-radius: var(--r); border: 1px solid var(--rule-2); background: var(--card); color: var(--ink); font-size: var(--t-m); font-weight: 600; line-height: 1.3; text-decoration: none; white-space: nowrap; cursor: pointer; }
.btn:hover { background: var(--well); }
.btn.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
.btn.primary:hover { background: var(--accent-2); border-color: var(--accent-2); color: #fff; }
.btn:disabled { opacity: .55; cursor: default; }
.btn.icon-only { width: 44px; padding: 0; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.addcal { position: relative; }
.addcal > summary { list-style: none; }
.addcal > summary::-webkit-details-marker { display: none; }
.addcal[open] > summary { background: var(--accent-soft); }
.addcal > div { position: absolute; z-index: 5; top: calc(100% + 4px); inset-inline-start: 0; min-width: 100%; padding: 4px; background: var(--card); border: 1px solid var(--rule); border-radius: var(--r); box-shadow: var(--shadow); }
.addcal > div a { display: flex; align-items: center; min-height: 44px; padding: 0 12px; border-radius: var(--r); color: var(--ink); font-weight: 600; text-decoration: none; white-space: nowrap; }
.addcal > div a:hover { background: var(--well); }

/* greeting */
.hero .wrap { padding-top: 20px; padding-bottom: 16px; }
.hero .band { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; background: var(--photo); border-radius: var(--r-l); padding: 0 24px; overflow: hidden; }
.hero .band > div { padding: 26px 0; align-self: center; }
.hero h1 { font-size: var(--t-2xl); }
.hero p { margin-top: 4px; color: var(--ink-2); }
.hero .band img { display: block; width: 300px; max-width: 45%; height: auto; }
.quick { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.quick .call-text { display: inline-flex; flex-direction: column; text-align: start; }
.quick .call-text small { font-size: var(--t-s); font-weight: 400; color: var(--ink-3); white-space: normal; }

/* navigation: top tabs on wide screens, bottom bar on phones */
.tabs { position: sticky; top: calc(60px + env(safe-area-inset-top)); z-index: 15; background: var(--card); border-bottom: 1px solid var(--rule); }
.tabs .wrap { display: flex; gap: 24px; overflow-x: auto; scrollbar-width: none; }
.tabs a { display: inline-flex; align-items: center; min-height: 48px; color: var(--ink-2); font-weight: 600; text-decoration: none; white-space: nowrap; border-bottom: 2px solid transparent; }
.tabs a:hover { color: var(--ink); }
.tabs a:focus-visible { outline-offset: -2px; }
.tabs a.on { color: var(--accent); border-bottom-color: var(--accent); }
.tabs a svg.i, .tabs .short { display: none; }
@media (min-width: 720px) { .to-details { display: none !important; } }

main.wrap { padding-top: 20px; padding-bottom: 40px; }
main > h1 { margin-bottom: 14px; }
.view { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.card { background: var(--card); border: 1px solid var(--rule); border-radius: var(--r-l); padding: 20px; min-width: 0; }
.card > h2 { margin-bottom: 12px; display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.card > h2 .more { font-size: var(--t-m); font-weight: 600; }
.section-title { margin-top: 8px; }
.grid2 { display: grid; gap: 16px; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }
.empty { color: var(--ink-3); }

/* next appointment, appointments */
.appt { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 16px; align-items: center; }
.appt .when { font-size: var(--t-l); font-weight: 600; line-height: 1.35; }
.appt.next .when { font-size: var(--t-xl); }
.appt .actions { grid-column: 2; }

/* rows */
.rows > li { display: flex; align-items: center; gap: 12px; padding: 12px 0; border-top: 1px solid var(--rule); }
.rows > li:first-child { border-top: 0; padding-top: 0; }
.rows > li:last-child { padding-bottom: 0; }
.rows > li > bdi { font-weight: 600; }
.rows .grow, .grow { flex: 1; min-width: 0; }
.rows .grow b, .rows .grow .sub { display: block; }
.sub { color: var(--ink-3); font-size: var(--t-s); }
.badge { display: inline-block; font-size: var(--t-s); font-weight: 600; padding: 2px 8px; border-radius: var(--r); white-space: nowrap; background: var(--accent-soft); color: var(--accent); }
.badge.bad { background: var(--bad-soft); color: var(--bad); } .badge.warn { background: var(--warn-soft); color: var(--warn); } .badge.ok { background: var(--ok-soft); color: var(--ok); } .badge.grey { background: var(--well); color: var(--ink-3); }

/* pets */
.avatar { width: 56px; height: 56px; border-radius: 50%; background: var(--photo); color: var(--accent); display: grid; place-items: center; overflow: hidden; flex: none; }
.avatar.lg { width: 72px; height: 72px; }
.avatar.xl { width: 104px; height: 104px; }
.avatar img { width: 100%; height: 100%; object-fit: cover; }
.pet-rows { padding: 0; overflow: hidden; }
.pet-rows > h2 { padding: 20px 20px 0; margin-bottom: 4px; }
.pet-rows a { display: flex; align-items: center; gap: 14px; padding: 14px 20px; color: inherit; text-decoration: none; }
.pet-rows a:hover { background: var(--well); }
.pet-rows a:focus-visible { outline-offset: -2px; }
.pet-rows li + li { border-top: 1px solid var(--rule); }
.pet-rows a b { font-size: var(--t-l); }
.pet-rows a > svg.i { color: var(--ink-3); }
.greyed .avatar { filter: grayscale(1); opacity: .7; }
.pet-head { display: flex; align-items: center; gap: 18px; }
.pet-head h1 { font-size: var(--t-2xl); line-height: 1.2; }
.pet-head .badge { margin-top: 6px; }
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 14px 20px; }
.profile-head .facts { margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--rule); }
.facts dt { font-size: var(--t-s); color: var(--ink-3); }
.facts dd { font-weight: 600; }
.facts.lines { grid-template-columns: minmax(0, 1fr); }
.back-link { display: inline-flex; align-items: center; gap: 4px; min-height: 36px; margin-bottom: 8px; text-decoration: none; font-weight: 600; }
[dir="ltr"] svg.back { transform: scaleX(-1); }
.wchart { width: 100%; height: 110px; display: block; margin: 4px 0 8px; }
.wchart polyline { fill: none; stroke: var(--accent); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.wchart circle { fill: var(--accent); }

/* choices: which pet, which reason, which day */
.filters { display: flex; flex-wrap: wrap; gap: 8px; }
.filters button { border: 1px solid var(--rule-2); background: var(--card); border-radius: var(--r); min-height: 44px; padding: 6px 14px; font-weight: 600; cursor: pointer; }
.filters button:hover { background: var(--well); }
.filters button.on { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }

/* booking */
.emergency { background: var(--bad-soft); border-color: transparent; }
.book-msg { display: flex; gap: 12px; align-items: flex-start; border-color: transparent; }
.book-msg > svg.i { margin-top: 3px; }
.book-msg.ok { background: var(--ok-soft); } .book-msg.ok > svg.i { color: var(--ok); }
.book-msg.bad { background: var(--warn-soft); } .book-msg.bad > svg.i { color: var(--warn); }
.label { display: block; font-weight: 600; margin: 16px 0 8px; }
.label:first-child { margin-top: 0; }
.filters.days { flex-wrap: nowrap; overflow-x: auto; margin: 0 -20px; padding: 2px 20px 8px; }
.filters.days button { flex: none; display: grid; justify-items: center; min-width: 82px; padding: 6px 10px; line-height: 1.35; }
.filters.days span { font-size: var(--t-s); font-weight: 400; }
.filters.days button.full:not(.on) { color: var(--ink-3); background: var(--well); }
.slots { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 8px; margin-top: 12px; }
.slot { display: grid; place-items: center; min-height: 48px; border-radius: var(--r); font-weight: 600; }
.slot.free { border: 1px solid var(--accent); background: var(--card); color: var(--accent); cursor: pointer; }
.slot.free:hover { background: var(--accent-soft); }
.slot.free.on { background: var(--accent); color: var(--on-accent); }
.slot.booked { background: var(--well); color: var(--ink-3); font-weight: 400; line-height: 1.2; }
.slot.booked bdi { text-decoration: line-through; }
.slot.booked small { font-size: var(--t-s); }
.book-confirm textarea { display: block; width: 100%; font-size: 16px; border: 1px solid var(--rule-2); border-radius: var(--r); padding: 10px; background: var(--card); color: var(--ink); }

/* prescriptions, requests, consent forms */
.rec-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.rec-head b { font-size: var(--t-l); }
.dx { margin-top: 12px; }
.dx span { display: block; font-size: var(--t-s); color: var(--ink-3); }
.dx b { font-weight: 600; }
.drug { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--rule); }
.tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
.tags span { background: var(--well); border: 1px solid var(--rule); border-radius: var(--r); padding: 2px 8px; color: var(--ink-2); font-size: var(--t-s); }
.xray-gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 16px; }
.xg-item { display: flex; flex-direction: column; gap: 4px; text-decoration: none; color: var(--ink-2); font-size: var(--t-s); }
.xg-item img, .xg-file { width: 100%; aspect-ratio: 1; object-fit: contain; background: #0b1213; border-radius: var(--r); }
.xg-file { display: grid; place-items: center; align-content: center; gap: 4px; background: var(--well); color: var(--ink-2); }
.xg-name { color: var(--ink-3); }
a.consent-alert { display: flex; gap: 12px; align-items: center; color: inherit; text-decoration: none; background: var(--warn-soft); border-color: transparent; }
a.consent-alert .btn { flex: none; }
.consent-item .book-msg { margin-top: 12px; padding: 10px 12px; }
.consent-how { margin-top: 12px; }

/* lost & found */
.found-alert { background: var(--bad-soft); border-color: var(--bad); }
.found-head b { font-size: var(--t-l); color: var(--bad); }
.found-msg { margin: 10px 0; }

/* lab results */
details.labday { border-top: 1px solid var(--rule); padding: 8px 0; }
details.labday summary, details.more-visits summary, details.credits summary { cursor: pointer; font-weight: 600; min-height: 36px; padding: 6px 0; }
details.labday .badge { margin-inline-start: 8px; }
table.labt { overflow-wrap: break-word; width: 100%; border-collapse: collapse; margin-top: 4px; }
table.labt th { text-align: start; font-size: var(--t-s); color: var(--ink-3); font-weight: 600; padding: 4px 0; padding-inline-end: 10px; border-bottom: 1px solid var(--rule); }
table.labt td { padding: 8px 0; padding-inline-end: 10px; border-bottom: 1px solid var(--rule); vertical-align: top; }
table.labt tr:last-child td { border-bottom: 0; }
table.labt tr.flag td { color: var(--bad); }
table.labt .badge { margin-inline-start: 6px; }
details.more-visits { margin-top: 10px; }
details.more-visits summary { color: var(--accent); }

.about p + p, .about details { margin-top: 10px; }
.credits li { padding: 4px 0; font-size: var(--t-s); }
footer.site { padding-bottom: 32px; font-size: var(--t-s); color: var(--ink-3); }
.gone { min-height: 80vh; min-height: 80svh; display: grid; place-items: center; text-align: center; padding: 24px 16px; }
.gone .avatar { margin: 0 auto 14px; }
.skeleton { height: 140px; max-width: 888px; margin: 80px auto 0; border-radius: var(--r-l); background: var(--card); }

/* a call to the clinic over the internet (28 Nov 2026) */
#call-layer:empty { display: none; }
.call-sheet { position: fixed; inset-inline: 12px; bottom: max(12px, env(safe-area-inset-bottom)); z-index: 50; max-width: 440px; margin-inline: auto; background: var(--card); border: 1px solid var(--rule); border-radius: var(--r-l); box-shadow: var(--shadow); padding: 20px; }
.call-sheet.live { background: #1f5558; border-color: #1f5558; color: #fff; }
.call-head small { display: block; font-size: var(--t-s); }
.call-head b { font-size: var(--t-l); }
.call-state { margin: 12px 0 16px; }
.call-timer { font-variant-numeric: tabular-nums; }
.call-buttons { display: flex; flex-wrap: wrap; gap: 8px; }
.call-sheet.live .btn { background: transparent; border-color: rgb(255 255 255 / .5); color: #fff; }
.call-sheet.live .btn.on { background: #fff; color: #1f5558; }
.call-sheet.live .btn.hangup { background: #b01c4b; border-color: #b01c4b; }
.call-sheet .hang { display: inline-grid; transform: rotate(135deg); }

@media (max-width: 719px) {
  body { padding-bottom: calc(64px + env(safe-area-inset-bottom)); }
  .brand span { display: none; }
  .grid2 { grid-template-columns: minmax(0, 1fr); }
  .card { padding: 16px; }
  .pet-rows { padding: 0; }
  .pet-rows > h2 { padding: 16px 16px 0; }
  .pet-rows a { padding: 12px 16px; }
  .hero .wrap { padding-top: 16px; padding-bottom: 0; }
  .hero .band { flex-direction: column; align-items: stretch; gap: 0; padding: 0 16px; }
  .hero .band > div { padding: 18px 0 6px; align-self: stretch; }
  .hero h1 { font-size: var(--t-xl); }
  .hero .band img { width: 210px; max-width: 70%; align-self: flex-end; }
  .quick { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .quick .wide { grid-column: 1 / -1; }
  .appt .actions { grid-column: 1 / -1; }
  .appt.next .when { font-size: var(--t-l); }
  .filters.days { margin-inline: -16px; padding-inline: 16px; }
  .tabs { position: fixed; top: auto; bottom: 0; inset-inline: 0; border-top: 1px solid var(--rule); border-bottom: 0; padding-bottom: env(safe-area-inset-bottom); }
  .tabs .wrap { padding: 0; gap: 0; }
  .tabs a { flex: 1 1 0; min-width: 0; flex-direction: column; justify-content: center; gap: 2px; min-height: 60px; font-size: var(--t-s); border: 0; line-height: 1.3; }
  .tabs a.v-details { display: none; }
  .tabs a svg.i { display: block; width: 22px; height: 22px; }
  .tabs .short { display: inline; } .tabs .long { display: none; }
}
@media print {
  :root { --bg: #fff; --card: #fff; }
  #call-layer, .topbar, .tabs, .quick, .actions, .filters, .no-print, .status, .hero img { display: none !important; }
  .hero .band { background: none; padding: 0; }
  body { padding: 0; }
  .card { break-inside: avoid; }
}
</style>
</head>
<body>
<div id="app"><div class="skeleton"></div></div>
<script nonce="${nonce}">
(() => {
  const TEXT = ${text};
  const FOUND = ${found ? 'true' : 'false'};
  const TZ = '${TZ}';
  const CREDITS = ${credits};
  const SPECIES_PHOTO = { DOG: 'dog', CAT: 'cat', BIRD: 'bird', RABBIT: 'rabbit', REPTILE: 'reptile', HAMSTER: 'hamster', TURTLE: 'turtle' };
  const ICONS = {
    home: 'M3 11l9-7 9 7M5 10v10h14V10',
    paw: 'M12 13c-3 0-5 3-5 5s2 2.5 5 2.5 5-.5 5-2.5-2-5-5-5zM6 9a2 2 0 100-4 2 2 0 000 4zM18 9a2 2 0 100-4 2 2 0 000 4zM9.5 6a2 2 0 100-4 2 2 0 000 4zM14.5 6a2 2 0 100-4 2 2 0 000 4z',
    calendar: 'M4 5h16v15H4zM4 9h16M9 3v4M15 3v4',
    pill: 'M10.5 20.5a5 5 0 01-7-7l6-6a5 5 0 017 7zM8.5 8.5l7 7',
    user: 'M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z',
    phone: 'M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2 2 2 0 014.1 2h3a2 2 0 012 1.7c.1 1 .4 1.9.7 2.8a2 2 0 01-.5 2.1L8 9.9a16 16 0 006 6l1.3-1.3a2 2 0 012.1-.5c.9.3 1.8.6 2.8.7a2 2 0 011.7 2z',
    chat: 'M21 11.5a8.4 8.4 0 01-12.3 7.4L3 21l2.1-5.6A8.4 8.4 0 1121 11.5z',
    print: 'M6 9V2h12v7M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2M6 14h12v8H6z',
    syringe: 'M18 2l4 4M17 7l3-3M19 9L9 19l-4 1 1-4L16 6zM14 8l2 2M11 11l2 2',
    check: 'M20 6L9 17l-5-5',
    alert: 'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z',
    chevron: 'M9 18l6-6-6-6',
    download: 'M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3',
    globe: 'M12 22a10 10 0 100-20 10 10 0 000 20zM2 12h20M12 2a15 15 0 010 20M12 2a15 15 0 000 20',
    mail: 'M4 4h16v16H4zM4 6l8 7 8-7',
    pin: 'M12 22s-7-6.1-7-12a7 7 0 0114 0c0 5.9-7 12-7 12zM12 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
    shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
    eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
    clip: 'M9 4h6v3H9zM9 5H6a1 1 0 00-1 1v14a1 1 0 001 1h12a1 1 0 001-1V6a1 1 0 00-1-1h-3M9 12h6M9 16h4',
    flask: 'M9 3h6M10 3v6L4.5 18.5A1.7 1.7 0 006 21h12a1.7 1.7 0 001.5-2.5L14 9V3M7.5 15h9',
    steth: 'M5 3v6a5 5 0 0010 0V3M10 14v2a5 5 0 0010 0v-2M20 11a2 2 0 100 4 2 2 0 000-4z',
    chart: 'M3 3v18h18M7 15l4-4 3 3 5-6',
    star: 'M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z',
    pen: 'M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z',
    upload: 'M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12',
    mic: 'M12 2a3 3 0 00-3 3v7a3 3 0 006 0V5a3 3 0 00-3-3zM19 10v2a7 7 0 01-14 0v-2M12 19v3M8 22h8',
    micoff: 'M3 3l18 18M9 9v3a3 3 0 005.1 2.1M15 9.3V5a3 3 0 00-5.9-.7M17 16.9A7 7 0 015 12v-2M19 10v2c0 .4 0 .8-.1 1.2M12 19v3M8 22h8',
  };
  const VIEWS = ['home', 'pets', 'appointments', 'prescriptions', 'requests', 'details'];
  const NAV_ICON = { home: 'home', pets: 'paw', appointments: 'calendar', prescriptions: 'pill', requests: 'clip', details: 'user', book: 'calendar', consents: 'pen' };
  const EXTRA_VIEWS = ['book', 'consents']; // reached from buttons (and the clinic's WhatsApp link), not the tab bar
  const base = location.pathname.replace(/\\/+$/, '');
  let lang = null;
  try { lang = localStorage.getItem('owner-page-lang'); } catch (e) {}
  let d = null;
  let petFilter = 'all';
  let connected = true;
  let gone = !FOUND;

  const L = () => lang || (d && d.clinic.locale) || 'ar';
  const T = () => TEXT[L()];
  const fill = (s, v) => Object.keys(v || {}).reduce((a, k) => a.split('{' + k + '}').join(String(v[k])), s || '');
  const t = (k, v) => fill(k.split('.').reduce((o, p) => (o ? o[p] : undefined), T()) || k, v);
  // '#pet:<id>' is a pet's own profile (shown under the Pets tab).
  const profileId = () => (location.hash.startsWith('#pet:') ? decodeURIComponent(location.hash.slice(5)) : null);
  const view = () => { if (profileId()) return 'pets'; const v = location.hash.slice(1); return VIEWS.includes(v) || EXTRA_VIEWS.includes(v) ? v : 'home'; };

  // Elements are built from text nodes only: nothing from the records is ever parsed as HTML.
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }
  function icon(name, cls) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('class', 'i' + (cls ? ' ' + cls : ''));
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', ICONS[name] || '');
    s.append(p);
    return s;
  }

  // ---- formatting (clinic time: Cairo; vaccination dates are calendar days)
  const tag = () => (L() === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');
  const isDay = (s) => typeof s === 'string' && s.length === 10;
  const asDate = (s) => (isDay(s) ? new Date(s + 'T00:00:00Z') : new Date(s));
  const zone = (s) => (isDay(s) ? 'UTC' : TZ);
  const f = (s, o) => new Intl.DateTimeFormat(tag(), Object.assign({ timeZone: zone(s) }, o)).format(asDate(s));
  const fmtDate = (s) => (s ? f(s, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const fmtLong = (s) => f(s, { weekday: 'long', day: 'numeric', month: 'long' });
  const fmtTime = (s) => f(s, { hour: 'numeric', minute: '2-digit' });
  const fmtNum = (n, digits) => new Intl.NumberFormat(tag(), { maximumFractionDigits: digits }).format(n);
  const dayOf = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
  const todayStr = () => dayOf(new Date().toISOString());
  const daysUntil = (day) => Math.round((Date.parse(day + 'T00:00:00Z') - Date.parse(todayStr() + 'T00:00:00Z')) / 86400000);
  function age(dob) {
    const [y, m, dd] = dob.split('-').map(Number);
    const [ty, tm, td] = todayStr().split('-').map(Number);
    let months = (ty - y) * 12 + (tm - m) - (td < dd ? 1 : 0);
    if (months < 0) months = 0;
    return { y: Math.floor(months / 12), m: months % 12 };
  }
  const e164 = (raw) => {
    if (!raw) return null;
    let n = String(raw).replace(/[^\\d+]/g, '');
    if (n.startsWith('+')) n = n.slice(1); else if (n.startsWith('00')) n = n.slice(2); else if (n.startsWith('0')) n = '20' + n.slice(1);
    return n.length >= 10 ? n : null;
  };
  const clinicName = () => (L() === 'en' ? d.clinic.name_en : d.clinic.name_ar) || d.clinic.name_en || d.clinic.name_ar || '';
  const firstName = () => String(d.owner.full_name || '').trim().split(/\\s+/)[0];
  const activePets = () => d.pets.filter((p) => p.status === 'ACTIVE');
  function greeting() {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: TZ }).format(new Date()));
    return t(hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening', { name: firstName() });
  }
  // "today", "tomorrow", "in 5 days", with each language's own plural forms.
  const inDays = (n) => new Intl.RelativeTimeFormat(tag(), { numeric: 'auto' }).format(n, 'day');
  const relDay = (iso) => inDays(Math.max(0, daysUntil(dayOf(iso))));
  const nDays = (n) => new Intl.NumberFormat(tag(), { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(n);
  const minutes = (n) => t('minutes', { n });
  /** Details in a row: each its own direction, so Arabic and English don't scramble; empty ones left out. */
  const meta = (...xs) => xs.filter((x) => x != null && x !== '' && x !== false).flatMap((x, i) => [i ? (L() === 'ar' ? '، ' : ', ') : null, h('bdi', null, x)]);
  function vaccState(v) {
    if (!v.next_due_at) return { cls: 'grey', text: null, n: null };
    const n = daysUntil(v.next_due_at);
    if (n < 0) return { cls: 'bad', text: t('overdue'), n };
    if (n === 0) return { cls: 'warn', text: t('dueToday'), n };
    if (n <= 7) return { cls: 'warn', text: inDays(n), n };
    if (n <= 30) return { cls: 'info', text: inDays(n), n };
    return { cls: 'ok', text: t('upToDate'), n };
  }
  const attention = () => activePets().flatMap((p) => p.vaccinations.map((v) => ({ p, v, s: vaccState(v) })))
    .filter((x) => x.s.n != null && x.s.n <= 30).sort((a, b) => a.s.n - b.s.n);

  // ---- calendar links
  function googleLink(a) {
    const start = new Date(a.scheduled_at);
    const end = new Date(start.getTime() + a.duration_min * 60000);
    const z = (x) => x.toISOString().replace(/[-:]/g, '').replace(/\\.\\d{3}/, '');
    const q = new URLSearchParams({
      action: 'TEMPLATE',
      text: t('eventTitle', { pet: a.pet_name, type: t('visitType.' + a.type), clinic: clinicName() }),
      dates: z(start) + '/' + z(end),
      details: [[d.clinic.phone, d.clinic.whatsapp].filter(Boolean).filter((v, i, xs) => xs.indexOf(v) === i).join(', '),
        d.clinic.address ? t('directionsIcs', { url: 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(d.clinic.address) }) : ''].filter(Boolean).join('\\n'),
      location: [clinicName(), d.clinic.address].filter(Boolean).join(', '),
      ctz: TZ,
    });
    return 'https://calendar.google.com/calendar/render?' + q.toString();
  }
  // Directions to the clinic: Apple Maps on iPhone / iPad / Mac, Google Maps everywhere else.
  const directionsUrl = (addr) => {
    const q = encodeURIComponent(addr);
    return /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) ? 'https://maps.apple.com/?daddr=' + q : 'https://www.google.com/maps/dir/?api=1&destination=' + q;
  };
  const feed = () => location.host + base + '/calendar.ics?lang=' + L();
  const calButtons = (a) => h('div', { class: 'actions' },
    h('details', { class: 'addcal' },
      h('summary', { class: 'btn' }, icon('calendar'), t('addToCalendar')),
      h('div', null,
        h('a', { href: googleLink(a), target: '_blank', rel: 'noopener noreferrer' }, t('addGoogle')),
        h('a', { href: base + '/a/' + encodeURIComponent(a.id) + '.ics?lang=' + L(), download: '' }, t('addIcs')))),
    directionsButton());
  const directionsButton = () => (d.clinic.address ? h('a', { class: 'btn directions', href: directionsUrl(d.clinic.address), target: '_blank', rel: 'noopener noreferrer' }, icon('pin'), t('directions')) : null);
  const waButton = (label) => (waClinic() ? h('a', { class: 'btn', href: 'https://wa.me/' + waClinic(), target: '_blank', rel: 'noopener noreferrer' }, icon('chat'), label || t('whatsappClinic')) : null);
  const telHref = (phone) => 'tel:' + String(phone).replace(/[^0-9+]/g, '');
  const waClinic = () => e164(d.clinic.whatsapp || d.clinic.phone);
  const petName = (id) => (d.pets.find((p) => p.id === id) || {}).name || '';
  // The pet's own photo, else a photograph of its species (credits on My details).
  const avatar = (p, cls) => {
    const src = p && (p.photo || (SPECIES_PHOTO[p.species] ? '/o-img/' + SPECIES_PHOTO[p.species] + '.webp' : null));
    return h('div', { class: 'avatar' + (cls ? ' ' + cls : '') }, src ? h('img', { src, alt: '' }) : icon('paw'));
  };
  const petById = (id) => d.pets.find((p) => p.id === id);
  const go = (v) => ({ href: '#' + v });

  // ---- chrome
  function topbar() {
    const other = L() === 'ar' ? 'en' : 'ar';
    return h('header', { class: 'topbar' }, h('div', { class: 'wrap' },
      h('div', { class: 'brand' }, d.clinic.logo ? h('img', { src: d.clinic.logo, alt: clinicName() }) : h('b', null, clinicName()), h('span', null, t('portalName'))),
      statusPill(),
      h('a', { class: 'btn icon-only to-details', href: '#details', 'aria-label': t('nav.details'), title: t('nav.details') }, icon('user')),
      h('button', { class: 'btn lang', type: 'button', lang: other, onclick: () => setLang(other) }, other === 'en' ? 'English' : 'العربية')));
  }
  // Read out to screen readers; seen only when the page has lost its connection.
  function statusPill() {
    return h('span', { class: 'status ' + (connected ? 'on sr' : 'off'), role: 'status', 'aria-live': 'polite', title: connected ? null : t('reconnecting') }, connected ? t('live') : t('offline'));
  }
  function hero() {
    const phone = d.clinic.phone || d.clinic.whatsapp;
    return h('section', { class: 'hero' }, h('div', { class: 'wrap' },
      h('div', { class: 'band' },
        h('div', null,
          h('h1', { class: 'hello' }, greeting()),
          h('p', null, t('lead', { clinic: clinicName() })),
          d.owner.code ? h('p', { class: 'small' }, t('customerId'), ' ', h('b', { class: 'ltr' }, d.owner.code)) : null),
        h('img', { src: '/o-img/group.webp', alt: '', width: 1613, height: 760 })),
      h('div', { class: 'quick' },
        bookButton('wide'),
        phone ? h('a', { class: 'btn', href: telHref(phone), 'aria-label': t('callClinic') }, icon('phone'), t('callShort')) : null,
        waButton(t('whatsapp')),
        callButton())));
  }
  function tabs() {
    return h('nav', { class: 'tabs', 'aria-label': clinicName() }, h('div', { class: 'wrap' },
      VIEWS.map((v) => h('a', { href: '#' + v, class: 'v-' + v + (view() === v ? ' on' : ''), 'aria-current': view() === v ? 'page' : null },
        icon(NAV_ICON[v]), h('span', { class: 'long' }, t('nav.' + v)), h('span', { class: 'short' }, t('navShort.' + v))))));
  }

  // ---- views
  function apptCard(a, next) {
    return h('article', { class: 'card appt' + (next ? ' next' : '') },
      avatar(petById(a.pet_id), 'lg'),
      h('div', null,
        h('div', { class: 'sub' }, next ? meta(t('nextAppointment'), relDay(a.scheduled_at)) : relDay(a.scheduled_at)),
        h('div', { class: 'when' }, meta(fmtLong(a.scheduled_at), fmtTime(a.scheduled_at))),
        h('div', null, meta(a.pet_name, t('visitType.' + a.type), minutes(a.duration_min)))),
      calButtons(a));
  }
  function nextCard() {
    const a = d.appointments[0];
    if (a) return apptCard(a, true);
    return h('div', { class: 'card' }, h('h2', null, t('noNext')), h('p', { class: 'muted' }, t('bookHint')));
  }
  function vaccRow(v, s, title, sub, badge) {
    return h('li', null, h('div', { class: 'grow' }, h('b', null, title), h('span', { class: 'sub' }, sub)), badge ? h('span', { class: 'badge ' + s.cls }, s.text) : null);
  }
  function attentionCard() {
    const list = attention();
    return h('section', { class: 'card' },
      h('h2', null, t('attention')),
      list.length ? h('ul', { class: 'rows' }, list.map(({ p, v, s }) => vaccRow(v, s, v.name, meta(p.name, t('nextDue', { date: fmtDate(v.next_due_at) })), true)))
        : h('p', { class: 'empty' }, t('allGood')));
  }
  function vaccinationsCard(p) {
    return h('section', { class: 'card' },
      h('h2', null, t('vaccinations')),
      p.vaccinations.length ? h('ul', { class: 'rows' }, p.vaccinations.map((v) => {
        const s = vaccState(v);
        return vaccRow(v, s, v.name, meta(t('given', { date: fmtDate(v.administered_at) }), v.next_due_at ? t('nextDue', { date: fmtDate(v.next_due_at) }) : null), s.text && p.status === 'ACTIVE');
      })) : h('p', { class: 'empty' }, t('noVaccinations')));
  }
  function recHead(title, sub, badge) {
    return h('div', { class: 'rec-head' }, h('div', null, h('b', null, h('bdi', null, title)), h('div', { class: 'sub' }, sub)), badge || null);
  }
  const rxSub = (v, noDate) => meta(noDate ? null : fmtDate(v.visited_at), t('visitType.' + v.type), v.vet_name ? t('byVet', { name: v.vet_name }) : null);
  const field = (label, value) => (value ? h('div', { class: 'dx' }, h('span', null, label), h('b', { dir: 'auto' }, value)) : null);
  function latestRxCard() {
    const v = d.prescriptions[0];
    return h('section', { class: 'card' },
      h('h2', null, t('latestRx'), d.prescriptions.length > 1 ? h('a', Object.assign({ class: 'more' }, go('prescriptions')), t('seeAll')) : null),
      v ? [recHead(v.pet_name, rxSub(v)), field(t('diagnosis'), v.diagnosis), v.items.map(drug)] : h('p', { class: 'empty' }, t('noPrescriptions')));
  }
  const ageText = (p) => {
    if (!p.date_of_birth) return null;
    const a = age(p.date_of_birth);
    return fill(T().ageValue, { y: a.y, m: a.m });
  };
  function petRows(title) {
    const list = activePets().concat(d.pets.filter((p) => p.status !== 'ACTIVE'));
    if (!list.length) return h('div', { class: 'card empty' }, t('noPets'));
    return h('section', { class: 'card pet-rows' }, title ? h('h2', null, title) : null,
      h('ul', null, list.map((p) => h('li', { class: p.status !== 'ACTIVE' ? 'greyed' : null },
        h('a', { class: 'pet-link', href: '#pet:' + encodeURIComponent(p.id) }, avatar(p),
          h('div', { class: 'grow' }, h('b', null, h('bdi', null, p.name)),
            h('div', { class: 'sub' }, meta(t('species.' + p.species), p.breed, ageText(p), p.weight ? fmtNum(p.weight.kg, 2) + '\u00a0' + t('kg') : null))),
          p.status !== 'ACTIVE' ? h('span', { class: 'badge grey' }, t('petStatus.' + p.status)) : null,
          icon('chevron', 'flip'))))));
  }
  function homeView() {
    return [foundBanner(), consentCard(), nextCard(), petRows(t('pets')), h('div', { class: 'grid2' }, attentionCard(), latestRxCard())];
  }
  /** One pet: its profile straight away. More: the list, each opening its profile. */
  function petsView() {
    return d.pets.length === 1 ? petProfile(d.pets[0]) : [petRows()];
  }

  function labSection(p) {
    const days = p.labs || [];
    if (!days.length) return null;
    const rng = (r) => (r.ref_low != null && r.ref_high != null ? r.ref_low + '–' + r.ref_high : r.ref_low != null ? '≥ ' + r.ref_low : r.ref_high != null ? '≤ ' + r.ref_high : '');
    const table = (day) => h('table', { class: 'labt' },
      h('thead', null, h('tr', null, h('th', null, t('labTest')), h('th', null, t('labResult')), h('th', null, t('labRange')))),
      h('tbody', null, day.items.map((r) => h('tr', { class: r.flag ? 'flag' : null },
        h('td', null, r.analyte, r.panel ? h('div', { class: 'sub' }, r.panel) : null),
        h('td', { class: 'ltr' }, h('b', null, r.value != null ? fmtNum(r.value, 2) : r.value_text || '—'), r.unit ? ' ' + r.unit : '',
          r.flag ? h('span', { class: 'badge bad' }, t(r.flag === 'H' ? 'labHigh' : 'labLow')) : null),
        h('td', { class: 'ltr muted' }, rng(r))))));
    return [
      h('h2', null, t('labResults')),
      days.map((day, i) => h('details', { class: 'labday', open: i === 0 ? true : null },
        h('summary', null, meta(fmtDate(day.date), t('labCount', { n: day.items.length })),
          day.items.some((r) => r.flag) ? h('span', { class: 'badge warn' }, t('labFlagged')) : null),
        table(day))),
    ];
  }

  function visitHistory(p) {
    const list = p.visits || [];
    const row = (v) => h('li', null, h('div', { class: 'grow' }, h('b', null, v.diagnosis || t('noDiagnosis')), h('span', { class: 'sub' }, rxSub(v))));
    return [
      h('h2', null, t('visitHistory')),
      !list.length ? h('p', { class: 'empty' }, t('noVisits'))
        : list.length <= 4 ? h('ul', { class: 'rows' }, list.map(row))
        : [h('ul', { class: 'rows' }, list.slice(0, 3).map(row)),
          h('details', { class: 'more-visits' }, h('summary', null, t('allVisits', { n: list.length })), h('ul', { class: 'rows' }, list.slice(3).map(row)))],
    ];
  }

  function appointmentsView() {
    const list = d.appointments;
    return [
      h('div', { class: 'no-print' }, bookButton()),
      list.length ? list.map((a) => apptCard(a)) : h('div', { class: 'card' }, h('h2', null, t('noAppointments')), h('p', { class: 'muted' }, t('bookHint'))),
      h('section', { class: 'card no-print' },
        h('h2', null, t('subscribe')),
        h('p', { class: 'muted' }, t('subscribeHint')),
        h('div', { class: 'actions' },
          h('a', { class: 'btn', href: 'webcal://' + feed() }, t('subscribeApple')),
          h('a', { class: 'btn', href: 'https://calendar.google.com/calendar/render?cid=' + encodeURIComponent('webcal://' + feed()), target: '_blank', rel: 'noopener noreferrer' }, t('subscribeGoogle')))),
    ];
  }

  function drug(r) {
    return h('div', { class: 'drug' },
      h('b', null, h('bdi', null, r.drug)),
      h('div', null, meta(r.dose, r.frequency, r.duration_days ? nDays(r.duration_days) : null)),
      r.instructions ? h('div', { class: 'muted' }, h('bdi', null, r.instructions)) : null);
  }
  const rxCard = (v, onProfile) => h('article', { class: 'card' },
    recHead(onProfile ? fmtDate(v.visited_at) : v.pet_name, rxSub(v, onProfile)), field(t('diagnosis'), v.diagnosis), v.items.map(drug), h('div', { class: 'actions' }, docButton('rx', v.visit_id)));
  function prescriptionsView() {
    const all = d.prescriptions;
    if (!all.length) return [h('div', { class: 'card empty' }, t('noPrescriptions'))];
    const petIds = [...new Set(all.map((v) => v.pet_id))];
    if (petFilter !== 'all' && !petIds.includes(petFilter)) petFilter = 'all';
    const list = petFilter === 'all' ? all : all.filter((v) => v.pet_id === petFilter);
    return [
      petIds.length > 1 ? h('div', { class: 'filters', role: 'group' },
        h('button', { type: 'button', class: petFilter === 'all' ? 'on' : null, onclick: () => { petFilter = 'all'; render(); } }, t('allPets')),
        petIds.map((id) => h('button', { type: 'button', class: petFilter === id ? 'on' : null, onclick: () => { petFilter = id; render(); } }, petName(id) || '—'))) : null,
      list.map((v) => rxCard(v)),
    ];
  }

  // ---- requests: X-ray and lab requests from the vet, and the pet's X-ray images
  let reqPet = 'all';
  function itemLabel(kind, key) {
    if (kind === 'LAB') return (T().labTests || {})[key] || key;
    const p = key.split('.');
    if (p[0] === 'opt') return t('xray.opt.' + p[1]);
    return t('xray.region.' + p[0]) + ': ' + t('xray.view.' + p[1]) + (p[2] ? ' (' + t(p[2] === 'L' ? 'xray.left' : 'xray.right') + ')' : '');
  }
  function requestCard(r, onProfile) {
    return h('article', { class: 'card req-card' },
      recHead(onProfile ? fmtDate(r.requested_at) : r.pet_name, meta(onProfile ? null : fmtDate(r.requested_at), r.by ? t('requestedBy', { name: r.by }) : null), h('span', { class: 'badge ' + (r.status === 'DONE' ? 'ok' : 'warn') }, t('reqStatus.' + r.status))),
      r.items.length ? h('div', { class: 'tags req-tags' }, r.items.map((k) => h('span', { dir: r.kind === 'LAB' ? 'ltr' : null }, itemLabel(r.kind, k)))) : null,
      field(t('otherTests'), r.other), field(t('vetNotes'), r.notes),
      h('div', { class: 'actions' }, pdfButton(r), docButton('req', r.id)));
  }
  // The document as the clinic prints it (logo, customer ID, address…), to save as a PDF or print (server/doc-page.mjs).
  function docButton(kind, id) {
    return h('a', { class: 'btn doc-link', href: base + '/doc/' + kind + '/' + encodeURIComponent(id) + '?lang=' + L() }, icon('print'), t('document'));
  }
  // A request's own PDF, made by the clinic when it saved the request: one tap downloads it.
  function pdfButton(r) {
    return r.pdf ? h('a', { class: 'btn primary pdf-link', href: base + '/f/' + encodeURIComponent(r.pdf) + '?download=1', download: r.pdf_name || '' }, icon('download'), t('downloadPdf')) : null;
  }
  function fileGallery(list) {
    return h('div', { class: 'card xray-gallery' }, list.map((x) => h('a', { href: base + '/f/' + encodeURIComponent(x.id), target: '_blank', rel: 'noopener', class: 'xg-item' },
      x.image ? h('img', { src: base + '/f/' + encodeURIComponent(x.id), alt: x.file_name, loading: 'lazy' }) : h('div', { class: 'xg-file' }, icon('download'), h('b', null, (x.file_name.split('.').pop() || '').toUpperCase())),
      h('span', null, meta(x.pet_name, fmtDate(x.at))),
      h('span', { class: 'xg-name', dir: 'auto' }, x.file_name))));
  }
  function requestsView() {
    const reqs = d.requests || [];
    const xr = d.xrays || [];
    if (!reqs.length && !xr.length) return [h('div', { class: 'card empty' }, t('noRequests'))];
    const petIds = [...new Set([...reqs.map((r) => r.pet_id), ...xr.map((x) => x.pet_id)])];
    if (reqPet !== 'all' && !petIds.includes(reqPet)) reqPet = 'all';
    const mine = (x) => reqPet === 'all' || x.pet_id === reqPet;
    const xrayReqs = reqs.filter((r) => r.kind === 'XRAY' && mine(r));
    const labReqs = reqs.filter((r) => r.kind === 'LAB' && mine(r));
    const imgs = xr.filter((x) => x.kind !== 'LAB' && mine(x));
    const labFiles = xr.filter((x) => x.kind === 'LAB' && mine(x));
    return [
      petIds.length > 1 ? h('div', { class: 'filters', role: 'group' },
        h('button', { type: 'button', class: reqPet === 'all' ? 'on' : null, onclick: () => { reqPet = 'all'; render(); } }, t('allPets')),
        petIds.map((id) => h('button', { type: 'button', class: reqPet === id ? 'on' : null, onclick: () => { reqPet = id; render(); } }, petName(id) || '—'))) : null,
      xrayReqs.length ? [h('h2', { class: 'section-title' }, t('xrayRequests')), xrayReqs.map((x) => requestCard(x))] : null,
      imgs.length ? [h('h2', { class: 'section-title' }, t('xrayImages')), fileGallery(imgs)] : null,
      labReqs.length ? [h('h2', { class: 'section-title' }, t('labRequests')), labReqs.map((x) => requestCard(x))] : null,
      labFiles.length ? [h('h2', { class: 'section-title' }, t('labFiles')), fileGallery(labFiles)] : null,
    ];
  }

  // ---- consent forms the clinic sent to sign at home (schema v26): download, sign, upload the signed copy here
  const consentMsg = {}; // consent id -> { ok, text } after an upload
  const uploading = {};
  const toSign = () => (d.consents || []).filter((c) => c.status === 'AWAITING');
  function consentCard() {
    const list = toSign();
    if (!list.length) return null;
    return h('a', { class: 'card consent-alert', href: '#consents' },
      h('div', { class: 'grow' },
        h('b', null, list.length === 1 ? t('consentToSign') : t('consentToSignN', { n: list.length })),
        list.map((c) => h('div', { class: 'small' }, meta(c.pet_name, c.procedure)))),
      h('span', { class: 'btn' }, t('consentOpen')));
  }
  // A phone photo can be several MB: send a smaller JPEG (still sharp enough to read the page) when it is large.
  function shrink(dataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const max = 2400;
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const cv = document.createElement('canvas');
        cv.width = Math.round(img.width * k);
        cv.height = Math.round(img.height * k);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        resolve(cv.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }
  function readFile(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });
  }
  async function sendSigned(c, file) {
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) { consentMsg[c.id] = { ok: false, text: t('consentTooBig') }; render(); return; }
    uploading[c.id] = true;
    consentMsg[c.id] = null;
    render();
    let res = null;
    let body = {};
    try {
      let url = await readFile(file);
      if (['data:image/jpeg', 'data:image/png', 'data:image/webp'].some((p) => url.startsWith(p)) && file.size > 1.5 * 1024 * 1024) url = await shrink(url);
      res = await fetch(base + '/consent/' + encodeURIComponent(c.id) + '/upload', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: { name: file.name, data: url.slice(url.indexOf(',') + 1) } }),
      });
      body = await res.json().catch(() => ({}));
    } catch (e) {}
    uploading[c.id] = false;
    if (res && res.ok) { consentMsg[c.id] = { ok: true, text: t('consentUploaded') }; load(); }
    else if (res && res.status === 413) consentMsg[c.id] = { ok: false, text: t('consentTooBig') };
    else if (res && res.status === 400 && body.error === 'file_type') consentMsg[c.id] = { ok: false, text: t('consentBadType') };
    else if (res && res.status === 429) consentMsg[c.id] = { ok: false, text: t('consentTooMany') };
    else consentMsg[c.id] = { ok: false, text: t('consentUploadFailed') };
    render();
  }
  function uploadButton(c) {
    const busy = !!uploading[c.id];
    return h('button', { type: 'button', class: 'btn ' + (c.status === 'AWAITING' ? 'primary' : '') + ' consent-upload', disabled: busy ? true : null, onclick: () => {
      // The phone offers the camera, photos or files; the input is not shown.
      const input = h('input', { type: 'file', accept: 'image/*,application/pdf', hidden: true });
      input.addEventListener('change', () => { const f = input.files && input.files[0]; input.remove(); sendSigned(c, f); });
      document.body.append(input);
      input.click();
    } }, icon('upload'), busy ? t('consentUploading') : c.status === 'AWAITING' ? t('consentUpload') : t('consentUploadAgain'));
  }
  function consentItem(c) {
    const cls = c.status === 'SIGNED' ? 'ok' : c.status === 'RECEIVED' ? 'info' : 'warn';
    const msg = consentMsg[c.id];
    const open = c.status === 'AWAITING' || c.status === 'RECEIVED';
    return h('article', { class: 'card consent-item', id: 'consent-' + c.id },
      recHead(c.pet_name, t('consentSent', { date: fmtDate(c.sent_at) }), h('span', { class: 'badge ' + cls }, t('consentStatus.' + c.status))),
      field(t('consentProcedure'), c.procedure),
      c.status === 'AWAITING' ? h('p', { class: 'consent-how' }, t('consentHow')) : null,
      msg ? h('div', { class: 'card book-msg ' + (msg.ok ? 'ok' : 'bad'), role: 'status' }, icon(msg.ok ? 'check' : 'alert'), h('div', null, msg.text)) : null,
      h('div', { class: 'actions' },
        c.pdf ? h('a', { class: 'btn pdf-link', href: base + '/f/' + encodeURIComponent(c.pdf) + '?download=1', download: c.pdf_name || '' }, icon('download'), t('downloadPdf')) : null,
        docButton('consent', c.id),
        open ? uploadButton(c) : null,
        c.signed_file ? h('a', { class: 'btn', href: base + '/f/' + encodeURIComponent(c.signed_file), target: '_blank', rel: 'noopener' }, icon('eye'), t('consentSignedCopy')) : null));
  }
  function consentsView() {
    const list = d.consents || [];
    if (!list.length) return [h('div', { class: 'card empty' }, t('noConsents'))];
    return list.map(consentItem);
  }

  function detailsView() {
    const o = d.owner;
    const c = d.clinic;
    const facts = (...rows) => h('dl', { class: 'facts lines' }, rows.filter((x) => x && x[1]).map(([k, v, ltr]) => h('div', null, h('dt', null, k), h('dd', null, h('bdi', ltr ? { class: 'ltr' } : null, v)))));
    return [
      h('div', { class: 'grid2' },
        h('section', { class: 'card' },
          h('h2', null, t('yourDetails')),
          facts([t('customerId'), o.code, true], [t('name'), o.full_name], [t('phone'), o.phone, true],
            o.whatsapp !== o.phone && [t('whatsapp'), o.whatsapp, true], [t('email'), o.email, true], [t('address'), o.address]),
          h('p', { class: 'muted small consent-how' }, t('detailsHint'))),
        h('section', { class: 'card' },
          h('h2', null, t('contactTitle')),
          facts([t('name'), clinicName()], [t('phone'), c.phone, true], c.whatsapp !== c.phone && [t('whatsapp'), c.whatsapp, true], [t('address'), c.address]),
          h('div', { class: 'actions' }, directionsButton(), waButton(t('whatsapp'))))),
      h('section', { class: 'card about' },
        h('h2', null, t('aboutPage')),
        h('p', null, t('privacy')),
        h('p', null, t('installHint')),
        h('details', { class: 'credits' }, h('summary', null, t('credits')),
          h('p', { class: 'small' }, t('creditsHint'), ' ', h('a', { href: 'https://creativecommons.org/licenses/by/2.0/', target: '_blank', rel: 'noopener noreferrer' }, 'CC BY 2.0')),
          h('ul', null, CREDITS.map((x) => h('li', null, meta(t('species.' + x.species), h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer' }, x.title), x.by)))))),
    ];
  }

  // ---- lost & found: someone scanned a collar tag and pressed Alert
  function mapLink(f) { return 'https://www.google.com/maps?q=' + f.lat + ',' + f.lng; }
  function foundBanner(petId) {
    const list = (d.found || []).filter((f) => !petId || f.pet_id === petId);
    if (!list.length) return null;
    return list.map((f) => {
      const wa = e164(f.finder_phone);
      return h('div', { class: 'card found-alert', role: 'alert' },
        h('div', { class: 'found-head' }, h('b', null, t('foundTitle', { pet: f.pet_name })), h('div', { class: 'small' }, t('foundWhen', { time: fmtLong(f.at) + ', ' + fmtTime(f.at) }))),
        f.message ? h('p', { class: 'found-msg', dir: 'auto' }, f.message) : null,
        f.finder_name ? h('div', { class: 'small' }, t('foundBy', { name: f.finder_name })) : null,
        f.lat == null ? h('div', { class: 'small' }, t('foundNoLocation')) : null,
        h('div', { class: 'small' }, t('foundClinicKnows')),
        h('div', { class: 'actions' },
          f.finder_phone ? h('a', { class: 'btn primary', href: telHref(f.finder_phone) }, icon('phone'), t('foundCall')) : null,
          f.lat != null ? h('a', { class: 'btn', href: mapLink(f), target: '_blank', rel: 'noopener noreferrer' }, icon('pin'), t('foundMap')) : null,
          wa ? h('a', { class: 'btn', href: 'https://wa.me/' + wa, target: '_blank', rel: 'noopener noreferrer' }, icon('chat'), t('whatsapp')) : null));
    });
  }

  // ---- a pet's own profile ('#pet:<id>')
  function weightChart(ws) {
    if (ws.length < 2) return null;
    const W = 300, H = 90, pad = 6;
    const xs = ws.map((w) => Date.parse(w.at)), ys = ws.map((w) => w.kg);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const X = (x) => pad + (x1 === x0 ? 0.5 : (x - x0) / (x1 - x0)) * (W - 2 * pad);
    const Y = (y) => H - pad - (y1 === y0 ? 0.5 : (y - y0) / (y1 - y0)) * (H - 2 * pad);
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('class', 'wchart');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', t('weightHistory'));
    const line = document.createElementNS(NS, 'polyline');
    line.setAttribute('points', ws.map((w) => X(Date.parse(w.at)).toFixed(1) + ',' + Y(w.kg).toFixed(1)).join(' '));
    svg.append(line);
    for (const w of ws) {
      const c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', X(Date.parse(w.at)).toFixed(1)); c.setAttribute('cy', Y(w.kg).toFixed(1)); c.setAttribute('r', '3.5');
      svg.append(c);
    }
    return svg;
  }
  function petProfile(p) {
    const facts = [
      [t('sexLabel'), meta(t('sex.' + p.sex), p.is_neutered ? t('neutered') : null)],
      p.date_of_birth ? [t('age'), ageText(p) + (p.dob_is_estimate ? ' (' + t('estimate') + ')' : '')] : null,
      p.date_of_birth ? [t('born'), fmtDate(p.date_of_birth)] : null,
      p.weight ? [t('weight'), fmtNum(p.weight.kg, 2) + '\u00a0' + t('kg')] : null,
      p.color ? [t('color'), p.color] : null,
      p.microchip_no ? [t('microchip'), h('span', { class: 'ltr' }, p.microchip_no)] : null,
    ].filter(Boolean);
    const appts = d.appointments.filter((x) => x.pet_id === p.id);
    const rx = d.prescriptions.filter((x) => x.pet_id === p.id);
    const reqs = (d.requests || []).filter((x) => x.pet_id === p.id);
    const imgs = (d.xrays || []).filter((x) => x.pet_id === p.id);
    const ws = p.weights || [];
    return [
      foundBanner(p.id),
      h('article', { class: 'card profile-head' + (p.status !== 'ACTIVE' ? ' greyed' : '') },
        h('div', { class: 'pet-head' }, avatar(p, 'xl'),
          h('div', null,
            h('h1', null, h('bdi', null, p.name)),
            h('div', { class: 'muted' }, meta(t('species.' + p.species), p.breed)),
            p.status !== 'ACTIVE' ? h('span', { class: 'badge grey' }, t('petStatus.' + p.status)) : p.tag ? h('span', { class: 'badge' }, t('tagActive')) : null)),
        h('dl', { class: 'facts' }, facts.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))))),
      appts.length ? [h('h2', { class: 'section-title' }, t('appointments')), appts.map((x) => apptCard(x))] : null,
      h('div', { class: 'grid2' }, vaccinationsCard(p), h('section', { class: 'card' }, visitHistory(p))),
      rx.length ? [h('h2', { class: 'section-title' }, t('prescriptions')), rx.map((v) => rxCard(v, true))] : null,
      ws.length ? h('section', { class: 'card' },
        h('h2', null, t('weightHistory')),
        weightChart(ws),
        h('ul', { class: 'rows' }, ws.slice().reverse().slice(0, 6).map((w) => h('li', null, h('div', { class: 'grow' }, fmtDate(w.at)), h('bdi', null, fmtNum(w.kg, 2) + '\u00a0' + t('kg')))))) : null,
      (p.labs || []).length ? h('section', { class: 'card' }, labSection(p)) : null,
      reqs.length ? [h('h2', { class: 'section-title' }, t('requestsTitle')), reqs.map((x) => requestCard(x, true))] : null,
      imgs.filter((x) => x.kind !== 'LAB').length ? [h('h2', { class: 'section-title' }, t('xrayImages')), fileGallery(imgs.filter((x) => x.kind !== 'LAB'))] : null,
      imgs.filter((x) => x.kind === 'LAB').length ? [h('h2', { class: 'section-title' }, t('labFiles')), fileGallery(imgs.filter((x) => x.kind === 'LAB'))] : null,
    ];
  }

  // ---- render
  // ---- book an appointment (server/booking.mjs): the opening times for the next two weeks, each free or booked
  let slots = null;
  let slotsLoading = false;
  let bookDay = null;
  const pick = { pet: null, type: 'CHECKUP', at: null, note: '' };
  let bookMsg = null;
  let booking = false;
  const BOOK_TYPES = ['CHECKUP', 'VACCINATION', 'FOLLOW_UP', 'OTHER'];
  async function loadSlots() {
    if (slotsLoading) return;
    slotsLoading = true;
    try {
      const r = await fetch(base + '/slots', { cache: 'no-store' });
      if (r.ok) slots = await r.json();
    } catch (e) {}
    slotsLoading = false;
    if (view() === 'book') render();
  }
  function bookHours(hrs) {
    const day = (n) => new Intl.DateTimeFormat(tag(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + n))); // 7 Jan 2024 was a Sunday
    const at = (hhmm) => {
      const p = hhmm.split(':');
      return new Intl.DateTimeFormat(tag(), { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1, Number(p[0]), Number(p[1]))));
    };
    if (!hrs.week) return t('hoursLine', { first: day(hrs.days[0]), last: day(hrs.days[hrs.days.length - 1]), from: at(hrs.from), to: at(hrs.to) });
    // The Admin's working hours (15 Dec 2026): each run of days with the same hours, e.g. "Saturday to Wednesday, 5–10 PM; Thursday, 10 AM–12 PM".
    return hourRuns(hrs.week).map((r) => r.first === r.last
      ? t('hoursDay', { day: day(r.first), from: at(r.open), to: at(r.close) })
      : t('hoursLine', { first: day(r.first), last: day(r.last), from: at(r.open), to: at(r.close) })).join(L() === 'ar' ? '؛ ' : '; ');
  }
  /** Runs of days in a row (the week from Saturday) that have the same hours: [{ first, last, open, close }]. */
  function hourRuns(week) {
    const order = [6, 0, 1, 2, 3, 4, 5];
    const runs = [];
    order.forEach((d, i) => {
      const h = week[d];
      const prev = runs[runs.length - 1];
      if (!h) return;
      if (prev && prev.end === i - 1 && prev.open === h.open && prev.close === h.close) {
        prev.last = d;
        prev.end = i;
      } else runs.push({ first: d, last: d, end: i, open: h.open, close: h.close });
    });
    return runs;
  }
  async function confirmBooking() {
    if (booking || !pick.pet || !pick.at) return;
    booking = true;
    render();
    let res = null;
    let body = {};
    try {
      res = await fetch(base + '/book', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pet_id: pick.pet, at: pick.at, type: pick.type, note: pick.note }) });
      body = await res.json().catch(() => ({}));
    } catch (e) {}
    booking = false;
    if (res && res.ok) {
      const petName = (d.pets.find((p) => p.id === pick.pet) || {}).name || '';
      bookMsg = { ok: true, text: t('bookedOk', { pet: petName, date: fmtLong(pick.at), time: fmtTime(pick.at) }) };
      pick.at = null;
      pick.note = '';
      slots = null;
      load();
    } else if (res && res.status === 409) {
      bookMsg = { ok: false, text: t('slotTaken') };
      pick.at = null;
      slots = null;
    } else if (res && res.status === 429 && body.error === 'too_many') bookMsg = { ok: false, text: t('tooManyBookings', { n: body.n }) };
    else bookMsg = { ok: false, text: t('bookFailed') };
    render();
    window.scrollTo(0, 0);
  }
  function emergencyCard() {
    const phone = d.clinic.phone || d.clinic.whatsapp;
    return h('div', { class: 'card emergency' },
      h('b', null, t('emergencyTitle')), h('p', null, t('emergencyText')),
      h('div', { class: 'actions' },
        phone ? h('a', { class: 'btn primary', href: telHref(phone) }, icon('phone'), t('callDoctor')) : null,
        waButton(t('whatsapp'))));
  }
  function bookView() {
    if (!slots) loadSlots();
    const pets = d.pets.filter((p) => p.status === 'ACTIVE');
    if (!pets.some((p) => p.id === pick.pet)) pick.pet = pets[0] ? pets[0].id : null;
    const out = [emergencyCard()];
    if (bookMsg) {
      out.push(h('div', { class: 'card book-msg ' + (bookMsg.ok ? 'ok' : 'bad'), role: 'status' }, icon(bookMsg.ok ? 'check' : 'alert'),
        h('div', null, bookMsg.text, bookMsg.ok ? h('div', { class: 'actions' }, h('a', { class: 'btn', href: '#appointments' }, t('nav.appointments'))) : null)));
    }
    if (!pets.length) return [...out, h('div', { class: 'card empty' }, t('noPets'))];
    if (!slots) return [...out, h('div', { class: 'card' }, h('div', { class: 'muted' }, '…'))];
    out.push(h('p', { class: 'muted book-hours' }, bookHours(slots.hours)));
    out.push(h('div', { class: 'card book-form' },
      h('div', { class: 'label' }, t('pickPet')),
      h('div', { class: 'filters pets-pick', role: 'group' }, pets.map((p) => h('button', { type: 'button', class: pick.pet === p.id ? 'on' : null, onclick: () => { pick.pet = p.id; render(); } }, p.name))),
      h('div', { class: 'label' }, t('pickType')),
      h('div', { class: 'filters', role: 'group' }, BOOK_TYPES.map((k) => h('button', { type: 'button', class: pick.type === k ? 'on' : null, onclick: () => { pick.type = k; render(); } }, t('visitType.' + k))))));
    const days = slots.days;
    if (!days.length) return [...out, h('div', { class: 'card empty' }, t('noSlots'))];
    if (!days.some((x) => x.date === bookDay)) bookDay = (days.find((x) => x.slots.some((s) => s.free)) || days[0]).date;
    const day = days.find((x) => x.date === bookDay);
    out.push(h('div', { class: 'card book-cal' },
      h('div', { class: 'label' }, t('pickSlot')),
      h('div', { class: 'filters days', role: 'group' }, days.map((x) => {
        const free = x.slots.filter((s) => s.free).length;
        return h('button', { type: 'button', class: (x.date === bookDay ? 'on' : '') + (free ? '' : ' full'), onclick: () => { bookDay = x.date; pick.at = null; render(); } },
          h('span', { class: 'dname' }, f(x.date, { weekday: 'short' })), h('b', null, f(x.date, { day: 'numeric', month: 'short' })),
          h('span', { class: 'dfree' }, free ? t('freeN', { n: free }) : t('full')));
      })),
      h('div', { class: 'slots' }, day.slots.map((s) => (s.free
        ? h('button', { type: 'button', class: 'slot free' + (pick.at === s.at ? ' on' : ''), 'aria-pressed': pick.at === s.at ? 'true' : 'false', onclick: () => { pick.at = s.at; bookMsg = null; render(); } }, h('bdi', null, fmtTime(s.at)))
        : h('span', { class: 'slot booked', title: t('booked') }, h('bdi', null, fmtTime(s.at)), h('small', null, t('booked'))))))));
    if (pick.at) {
      const petName = (pets.find((p) => p.id === pick.pet) || {}).name || '';
      out.push(h('div', { class: 'card book-confirm' },
        h('b', null, t('confirmTitle', { pet: petName, date: fmtLong(pick.at), time: fmtTime(pick.at) })),
        h('div', { class: 'muted small' }, meta(t('visitType.' + pick.type), minutes(slots.hours.slotMin))),
        h('label', { class: 'label', for: 'book-note' }, t('noteLabel')),
        h('textarea', { id: 'book-note', rows: 2, maxlength: 300, oninput: (e) => { pick.note = e.target.value; } }, pick.note),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary book-btn', disabled: booking ? true : null, onclick: confirmBooking }, booking ? '…' : t('confirmBooking')))));
    }
    return out;
  }
  const bookButton = (cls) => h('a', { class: 'btn primary book-link ' + (cls || ''), href: '#book' }, icon('calendar'), t('bookOnline'));


  // ---- "Call the clinic" over the internet (28 Nov 2026, change request). A voice call from this page to the clinic's
  // app (WebRTC, audio only), set up over a WebSocket to /o/<token>/call. In opening hours only; it rings the staff the
  // clinic chose to answer customer calls. The call screen lives outside #app, so the page refreshing keeps the call.
  const callLayer = document.createElement('div');
  callLayer.id = 'call-layer';
  document.body.appendChild(callLayer);
  let call = null; // { id, state, ws, pc, stream, audio, outIce, inIce, signalled, muted, startedAt, reason }
  let callTick = null;
  let tone = null;
  const hmMin = (s) => { const x = String(s).split(':').map(Number); return x[0] * 60 + x[1]; };
  function clinicOpenNow() {
    const c = d && d.call;
    if (!c || !c.enabled) return false;
    if (c.anyTime) return true; // calls at any time (the default; OWNER_CALLS_HOURS_ONLY=1 on the server limits them)
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const get = (k) => (parts.find((p) => p.type === k) || {}).value;
    const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
    const min = (Number(get('hour')) % 24) * 60 + Number(get('minute'));
    const open = c.week ? c.week[wd] : c.days.indexOf(wd) >= 0 ? { open: c.from, close: c.to } : null;
    return !!open && min >= hmMin(open.open) && min < (open.close === '00:00' ? 1440 : hmMin(open.close));
  }
  function hoursText() {
    const c = d.call;
    const day = (n) => new Intl.DateTimeFormat(L() === 'ar' ? 'ar-EG' : 'en-GB', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 10, 1 + n))); // 1 Nov 2026 is a Sunday
    // Per-day working hours (15 Dec 2026): one "days, time" piece per run of days with the same hours.
    if (c.week) {
      return hourRuns(c.week).map((r) => t('callHours', {
        days: r.first === r.last ? day(r.first) : day(r.first) + '–' + day(r.last),
        time: '\u2066' + r.open + '–' + r.close + '\u2069',
      })).join(L() === 'ar' ? '؛ ' : '; ');
    }
    // Days in a row (Saturday to Wednesday, across the week's end) read as a range.
    let run = c.days.length > 2;
    for (let i = 1; i < c.days.length; i++) if (c.days[i] !== (c.days[i - 1] + 1) % 7) run = false;
    const days = run ? day(c.days[0]) + '–' + day(c.days[c.days.length - 1]) : c.days.map(day).join(L() === 'ar' ? '، ' : ', ');
    // The time range is one left-to-right piece, or Arabic text reverses it (22:00–17:00).
    return t('callHours', { days: days, time: '\u2066' + c.from + '–' + c.to + '\u2069' });
  }
  function callButton() {
    if (!d.call || !d.call.enabled) return null;
    // Always a real button (closed: dimmed, with the hours under it); tapped while closed, the call screen says when
    // the clinic answers and offers WhatsApp (startCall checks the hours before asking for the microphone).
    const open = clinicOpenNow();
    return h('a', { href: '#', class: 'btn wide call-online' + (open ? '' : ' closed'), onclick: (e) => { e.preventDefault(); startCall(); } },
      icon('phone'), h('span', { class: 'call-text' }, h('span', null, t('callOnline')), open ? null : h('small', null, t('callWhen', { hours: hoursText() }))));
  }
  function playTone(on) {
    stopTone();
    if (!on) return;
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      const beep = () => {
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.frequency.value = 425;
        g.gain.setValueAtTime(0.04, ac.currentTime);
        g.gain.setValueAtTime(0, ac.currentTime + 1);
        o.connect(g); g.connect(ac.destination);
        o.start(); o.stop(ac.currentTime + 1.05);
      };
      beep();
      tone = { ac: ac, timer: setInterval(beep, 4000) };
    } catch (e) { tone = null; }
  }
  function stopTone() {
    if (!tone) return;
    clearInterval(tone.timer);
    try { tone.ac.close(); } catch (e) {}
    tone = null;
  }
  function callSend(action, extra) {
    if (call && call.ws && call.ws.readyState === 1) call.ws.send(JSON.stringify(Object.assign({ type: 'call', action: action, callId: call.id }, extra || {})));
  }
  async function startCall() {
    if (call && call.state !== 'ended') return;
    call = { id: crypto.randomUUID(), state: 'starting', outIce: [], inIce: [], signalled: false, muted: false };
    drawCall();
    if (!clinicOpenNow()) return endCall('closed');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    } catch (e) {
      return endCall('nomic');
    }
    if (!call || call.state === 'ended') { stream.getTracks().forEach((tr) => tr.stop()); return; }
    call.stream = stream;
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + base + '/call');
    call.ws = ws;
    ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch (e) { return; } onCallMessage(m).catch(() => hangUp('failed')); };
    ws.onclose = () => { if (call && call.ws === ws && call.state !== 'ended') endCall(call.state === 'active' ? 'ended' : 'failed'); };
  }
  async function onCallMessage(m) {
    if (!call || call.state === 'ended') return;
    if (m.type === 'hello') {
      if (!m.open) return endCall('closed');
      const pc = new RTCPeerConnection({ iceServers: m.iceServers || [] });
      call.pc = pc;
      call.stream.getTracks().forEach((tr) => pc.addTrack(tr, call.stream));
      pc.onicecandidate = (e) => {
        if (!e.candidate || !call || call.pc !== pc) return;
        const c = e.candidate.toJSON();
        if (call.signalled) callSend('ice', { candidate: c }); else call.outIce.push(c);
      };
      pc.ontrack = (e) => {
        if (!call) return;
        call.audio = call.audio || new Audio();
        call.audio.autoplay = true;
        call.audio.srcObject = e.streams[0] || new MediaStream([e.track]);
        call.audio.play().catch(() => {});
      };
      pc.onconnectionstatechange = () => {
        if (!call || call.pc !== pc) return;
        if (pc.connectionState === 'connected' && call.state !== 'active') { stopTone(); call.state = 'active'; call.startedAt = Date.now(); drawCall(); }
        else if (pc.connectionState === 'failed') hangUp('failed');
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      callSend('invite', { sdp: offer.sdp });
      call.signalled = true;
      call.outIce.forEach((c) => callSend('ice', { candidate: c }));
      call.outIce = [];
      return;
    }
    if (m.type !== 'call' || m.callId !== call.id) return;
    if (m.action === 'ringing') { call.state = 'ringing'; drawCall(); playTone(true); }
    else if (m.action === 'answer') {
      stopTone();
      call.state = 'connecting';
      drawCall();
      await call.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
      call.inIce.forEach((c) => call.pc.addIceCandidate(c).catch(() => {}));
      call.inIce = [];
    } else if (m.action === 'ice') {
      if (call.pc && call.pc.remoteDescription) call.pc.addIceCandidate(m.candidate).catch(() => {}); else call.inIce.push(m.candidate);
    } else if (m.action === 'closed') endCall('closed');
    else if (m.action === 'busy') endCall('busy');
    else if (m.action === 'unavailable' || m.action === 'declined' || m.action === 'timeout') endCall('noanswer');
    else if (m.action === 'ended') endCall('ended');
  }
  function hangUp(reason) {
    if (!call || call.state === 'ended') return;
    callSend(call.state === 'active' || call.state === 'connecting' ? 'end' : 'cancel');
    endCall(reason || 'ended');
  }
  function endCall(reason) {
    if (!call) return;
    stopTone();
    if (call.pc) call.pc.close();
    if (call.stream) call.stream.getTracks().forEach((tr) => tr.stop());
    if (call.audio) { call.audio.pause(); call.audio.srcObject = null; }
    const ws = call.ws;
    call.ws = null;
    call.pc = null;
    if (ws) { try { ws.close(); } catch (e) {} }
    call.state = 'ended';
    call.reason = reason;
    drawCall();
    if (reason === 'ended') setTimeout(() => { if (call && call.state === 'ended' && call.reason === 'ended') { call = null; drawCall(); } }, 4000);
  }
  function toggleMute() {
    if (!call || !call.stream) return;
    call.muted = !call.muted;
    call.stream.getAudioTracks().forEach((tr) => { tr.enabled = !call.muted; });
    drawCall();
  }
  const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  function drawCall() {
    clearInterval(callTick);
    if (!call || !d) { callLayer.replaceChildren(); return; }
    document.documentElement.dir = L() === 'ar' ? 'rtl' : 'ltr';
    const status = {
      starting: t('callStarting'), ringing: t('callRinging'), connecting: t('callConnecting'), active: t('callConnected'),
    }[call.state];
    const endText = call.state === 'ended' ? {
      ended: t('callEnded'), closed: t('callClosedNow', { hours: hoursText() }), busy: t('callBusy'), nomic: t('callNoMic'), failed: t('callFailed'), noanswer: t('callNoAnswer'),
    }[call.reason] : null;
    const timer = h('span', { class: 'call-timer' }, call.state === 'active' ? mmss(Date.now() - call.startedAt) : '');
    if (call.state === 'active') callTick = setInterval(() => { timer.textContent = mmss(Date.now() - call.startedAt); }, 1000);
    const wa = waClinic();
    const live = call.state !== 'ended';
    callLayer.replaceChildren(h('div', { class: 'call-sheet' + (live ? ' live' : ''), role: 'dialog', 'aria-live': 'assertive', 'aria-label': t('callTitle') },
      h('div', { class: 'call-head' },
        h('div', null, h('small', null, t('callTitle')), h('b', null, clinicName()))),
      h('p', { class: 'call-state' + (live ? '' : ' done') }, live ? status : endText, ' ', timer),
      h('div', { class: 'call-buttons' },
        live && call.state !== 'starting' ? h('button', { type: 'button', class: 'btn' + (call.muted ? ' on' : ''), onclick: toggleMute, 'aria-pressed': call.muted ? 'true' : 'false' }, icon(call.muted ? 'micoff' : 'mic'), call.muted ? t('unmute') : t('mute')) : null,
        live ? h('button', { type: 'button', class: 'btn hangup', onclick: () => hangUp('ended') }, h('span', { class: 'hang' }, icon('phone')), t('hangUp')) : null,
        !live && (call.reason === 'noanswer' || call.reason === 'closed') && wa ? h('a', { class: 'btn primary', href: 'https://wa.me/' + wa, target: '_blank', rel: 'noopener noreferrer' }, icon('chat'), t('whatsappClinic')) : null,
        !live ? h('button', { type: 'button', class: 'btn', onclick: () => { call = null; drawCall(); } }, t('callClose')) : null)));
  }

  function render() {
    const app = document.getElementById('app');
    document.documentElement.lang = L();
    document.documentElement.dir = L() === 'ar' ? 'rtl' : 'ltr';
    if (gone) {
      document.title = t('goneTitle');
      app.replaceChildren(h('div', { class: 'gone' }, h('div', null, h('div', { class: 'avatar lg' }, icon('paw')), h('h1', null, t('goneTitle')), h('p', { class: 'muted' }, t('goneBody')))));
      return;
    }
    if (!d) return;
    document.title = d.owner.full_name + ', ' + clinicName();
    // A pet's profile wears the paw; the rest of the owner's page the person.
    const fav = document.querySelector('link[rel=icon]');
    const favWant = profileId() ? ${JSON.stringify(PET_ICON)} : ${JSON.stringify(OWNER_ICON)};
    if (fav && fav.getAttribute('href') !== favWant) fav.setAttribute('href', favWant);
    const v = view();
    const pid = profileId();
    const profilePet = pid ? d.pets.find((p) => p.id === pid) : null;
    const body = profilePet ? petProfile(profilePet) : { home: homeView, pets: petsView, appointments: appointmentsView, prescriptions: prescriptionsView, requests: requestsView, details: detailsView, book: bookView, consents: consentsView }[v]();
    app.replaceChildren(...[
      topbar(),
      v === 'home' ? hero() : null,
      tabs(),
      h('main', { class: 'wrap' },
        profilePet ? h('a', { class: 'back-link', href: '#pets' }, icon('chevron', 'back'), t('nav.pets'))
          : v !== 'home' ? (v === 'pets' && d.pets.length === 1 ? null : h('h1', null, t('nav.' + v))) : null,
        h('div', { class: 'view view-' + v }, body)),
      h('footer', { class: 'site wrap' }, h('div', null, meta(clinicName(), d.clinic.address)), h('div', null, t('updated', { time: fmtTime(d.at) }))),
    ].filter(Boolean));
  }
  function refreshStatus() {
    const s = document.querySelector('.status');
    if (s && d) s.replaceWith(statusPill());
  }
  function setLang(l) {
    lang = l;
    try { localStorage.setItem('owner-page-lang', l); } catch (e) {}
    render();
  }
  window.addEventListener('hashchange', () => { if (view() === 'book') { slots = null; bookMsg = null; } render(); window.scrollTo(0, 0); });

  // A tap elsewhere closes an open "Add to calendar" list.
  document.addEventListener('click', (e) => document.querySelectorAll('details.addcal[open]').forEach((x) => { if (!x.contains(e.target) || e.target.closest('a')) x.open = false; }));

  let loading = null;
  async function load() {
    if (loading) return loading;
    loading = (async () => {
      try {
        const r = await fetch(base + '/data', { cache: 'no-store' });
        if (r.status === 404) { gone = true; if (es) es.close(); render(); return; }
        if (!r.ok) throw new Error(String(r.status));
        const next = await r.json();
        const changed = !d || next.version !== d.version;
        d = next;
        if (changed) render(); else refreshStatus();
      } catch (e) {
        connected = false;
        refreshStatus();
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  // Live: the server says "changed" the moment the clinic saves anything; the page fetches again.
  let es = null;
  let timer = null;
  function connect() {
    if (gone || !('EventSource' in window)) return;
    es = new EventSource(base + '/live');
    es.onopen = () => { connected = true; load(); };
    es.onmessage = () => { clearTimeout(timer); timer = setTimeout(() => { load(); if (view() === 'book') loadSlots(); }, 400); };
    es.onerror = () => {
      connected = false;
      refreshStatus();
      if (es.readyState === 2) load(); // the server refused the stream: the link may have been replaced
    };
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !gone) load(); });
  setInterval(() => { if (!gone) load(); }, 120000);

  // The call button turns on at opening time (and off at closing) without reloading the page.
  let wasOpen = null;
  setInterval(() => {
    if (!d || gone || view() !== 'home' || (call && call.state !== 'ended')) return;
    const open = clinicOpenNow();
    if (wasOpen !== null && open !== wasOpen) render();
    wasOpen = open;
  }, 60000);

  if (gone) render();
  else { load(); connect(); }
})();
</script>
</body>
</html>`;
}
