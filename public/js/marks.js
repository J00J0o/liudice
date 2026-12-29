// Hand-drawn line icons and a cut-paper desert skyline. No font or image requests.
const shapes={
  scan:'<path d="M2 8V3h5m10 0h5v5m0 8v5h-5M7 21H2v-5M6 7h4v4H6zm8 0h4v4h-4zM6 14h4v4H6zm8 0h2v2h2v2m-4 0v.2"/>',
  photo:'<rect x="2" y="4" width="20" height="16" rx="2"/><circle cx="8" cy="9" r="1.8"/><path d="m3 18 6-5 4 3 3-5 5 6"/>',
  dice:'<path d="m3 7 9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10"/><g fill="currentColor" stroke="none"><circle cx="12" cy="7" r="1.5"/><circle cx="6" cy="11.6" r="1"/><circle cx="9" cy="17" r="1"/><circle cx="15" cy="17" r="1"/><circle cx="17" cy="14" r="1"/><circle cx="19" cy="11" r="1"/></g>',
  refresh:'<path d="M3.3 10A9 9 0 0 1 19 6.4L21 9m0-6v6h-6m5.7 5A9 9 0 0 1 5 17.6L3 15m0 6v-6h6" stroke-width="2.2"/><path d="m12 10 1.7 2-1.7 2-1.7-2z" fill="currentColor" stroke="none"/>',
  bank:'<path d="M9 8 6 3l4 1 2-2 2 2 4-1-3 5c3 2 6 6 6 9s-3.8 5-9 5-9-2-9-5 3-7 6-9Zm-1 0h8m-4 3v8m2-6h-3a1.3 1.3 0 0 0 0 2.6h2a1.3 1.3 0 0 1 0 2.6h-3"/>',
  book:'<path d="M12 6c-2-2-6-3-10-2v15c4-1 8 0 10 2 2-2 6-3 10-2V4c-4-1-8 0-10 2Zm0 0v15M5 9l4 1m6 0 4-1M5 13l4 1m6 0 4-1"/>',
  sound:'<path d="M3 9h4l5-5v16l-5-5H3zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  mute:'<path d="M3 9h4l5-5v16l-5-5H3zm13 0 6 6m0-6-6 6"/>',
  exit:'<path d="M12 4H4v16h8M9 12h13m-5-5 5 5-5 5"/>',
  create:'<path d="M3 20V7l9-5 9 5v13H3zm9-11v8m-4-4h8"/>',
  join:'<path d="M12 4h9v16h-9M2 12h14m-5-5 5 5-5 5"/>',
  net:'<path d="M2 8q10-10 20 0M5 12q7-7 14 0M8 16q4-4 8 0"/><circle cx="12" cy="19.5" r="1.5" fill="currentColor"/>',
  pair:'<rect x="6" y="1.8" width="12" height="20.4" rx="2.3"/><path d="M10 5h4m-3 14h2M1 15V9l2 2m20-2v6l-2-2"/>',
  players:'<circle cx="9" cy="7" r="4"/><path d="M2 21v-2a7 7 0 0 1 14 0v2M16 4a4 4 0 0 1 0 7m2 3q4 1 4 6"/>',
  crown:'<path d="m2 6 6 5 4-8 4 8 6-5-3 12H5zm4 15h12"/><path d="m12 11 1.6 2-1.6 2-1.6-2z" fill="currentColor" stroke="none"/>',
  star:'<path d="m12 1 3.2 6.5 7.3-.2-3.7 6 3.4 6.4-7.1-.6L12 23l-3.1-3.9-7.1.6 3.4-6.4-3.7-6 7.3.2Z"/><circle cx="12" cy="13" r="3.3"/>',
  check:'<path d="m4 12 5 5L20 6" stroke-width="3"/>',
  remove:'<circle cx="9" cy="7" r="4"/><path d="M2 21v-2a7 7 0 0 1 14 0v2m0-11h7"/>',
  copy:'<rect x="8" y="8" width="13" height="14" rx="2"/><path d="M15 5V4a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10q0 2 2 2"/>',
  link:'<path d="m14 5 2-2a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0m-1 5-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0"/>',
  cup:'<path d="M6 3h12v5c0 4-2 8-6 8s-6-4-6-8zm6 13v5m-5 0h10M6 5H2q0 8 5 8M18 5h4q0 8-5 8"/>',
  cross:'<path d="M5 5 19 19M19 5 5 19"/>',
  hat:'<path d="M5 14 7 5q1-2 5 0 4-2 5 0l2 9M2 13q10 4 20 0 0 7-10 7T2 13Zm4-3q6 2 12 0"/>',
  clock:'<circle cx="12" cy="13" r="9"/><path d="M12 8v5l3 2M9 1h6"/>'
};
export function icon(name){
  return `<svg class="ico ico-${name}" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8">${shapes[name]||''}</svg>`;
}

export function flourish(){
  return `<svg aria-hidden="true" class="flourish" viewBox="0 0 260 22" fill="none" stroke="currentColor" stroke-width="1.2">
    <path d="M8 11h92q12 0 10-6c-3-7-16 3-20 8-7 9-26 3-17-1M252 11h-92q-12 0-10-6c3-7 16 3 20 8 7 9 26 3 17-1"/>
    <path fill="currentColor" stroke="none" d="m130 0 3.2 8 8 3-8 3-3.2 8-3.2-8-8-3 8-3zm-17 8 3 3-3 3-3-3zm34 0 3 3-3 3-3-3zM2 8l6 3-6 3zm256 0-6 3 6 3z"/></svg>`;
}

export function sunset(){
  return `<svg class="panorama" viewBox="0 0 760 315" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="dusk" x2="0" y2="1"><stop stop-color="#301821"/><stop offset=".42" stop-color="#984027"/><stop offset=".72" stop-color="#ef8a40"/><stop offset="1" stop-color="#ffc663"/></linearGradient>
      <linearGradient id="flare" x2="0" y2="1"><stop stop-color="#fff2ad"/><stop offset="1" stop-color="#ffae4f"/></linearGradient>
      <path id="sage" d="M-3 0v-38q-13 0-13-12v-12c0-4 6-4 6 0v12q0 6 7 6v-38c0-6 7-6 7 0v29q7 0 7-8v-10c0-4 6-4 6 0v13q0 11-13 11V0z"/>
      <path id="spark" d="m0-6 1.3 4.7L6 0 1.3 1.3 0 6-1.3 1.3-6 0l4.7-1.3z"/>
    </defs>
    <path fill="url(#dusk)" d="M0 0h760v315H0z"/>
    <circle cx="380" cy="268" r="83" fill="url(#flare)"/>
    <g stroke="#ffe4a4" stroke-width=".9" fill="none" opacity=".45">
      <circle cx="380" cy="268" r="88"/><circle cx="380" cy="268" r="95"/>
      ${Array.from({length:35},(_,i)=>`<path transform="rotate(${i*5.29} 380 268)" d="M280 268h-${i%2?20:49}" />`).join('')}
    </g>
    <g fill="#ffd68a" opacity=".87">
      <use href="#spark" x="136" y="71"/><use href="#spark" x="209" y="36"/><use href="#spark" x="579" y="85"/><use href="#spark" x="531" y="28"/><use href="#spark" x="99" y="145"/><use href="#spark" x="660" y="118"/>
      <path opacity=".6" d="m82 173 128-1-68-4-20 1zm386 17 114-3-80-3zm-336-43 98-3-72-1zm145 62 112 4-134-1zm99 15 111 2-56-5zm128-68 117-1-37-4-19 3z"/>
    </g>
    <path fill="#b94f27" d="M0 230 105 190l38 6 31-12 38 18 20-1 44 24 31 6 63 12 31-8 10-9 57 2 26-12 63-39 51 28 31-10 49 24 72-29v125H0z"/>
    <path fill="#74321f" d="m0 115 97 11 2 47 10 7 9 22 30 8 26-14 7-58 36-2 4 17 6-5 4 36 11 7 9 21 15 6 9-15 1-26 8-1 4 30 26 31 73 17 56-9 10-14 30-22 3-25 7-3 2-30 11-1 4 67 12 1 16-33 5-59 9-2 2-23 43 1 5 54 10 22 13 6 19 22 116-68v177H0Z"/>
    <path fill="#de7135" d="m181 138 6 1 1 30-9 17zm27 1 8-3 4 17 3 36-8-12-7-1zm69 41 2 3-2 21-9 9zm217-25 6-3-2 37-4 12zm48-25 6 5-2 33-9 14zm13-26 13 1-7 44-10 13zm19 19 6-16 4 30 4 17-9-4zm-90 64 4-1-4 21-10 7z"/>
    <path fill="#49211a" d="m0 211 82 10 37 4 20-3 35 2 64 18 60 3 44 18 51 1 43-6 57-21 46 1 12-9 56-6 29-14 124-4v110H0z"/>
    <g fill="#241112">
      <use href="#sage" transform="translate(121 266) scale(1.33)"/><use href="#sage" transform="translate(169 270) scale(.55)"/><use href="#sage" transform="translate(610 255) scale(-.8 .8)"/><use href="#sage" transform="translate(670 262) scale(1.45)"/>
      <path d="m0 225 95 19 8-5 23 10 16 6 48 3 6 5 25-1 64 10 81 7 106-10 51-19 67-8 18-4 13-7 10 5 68-20 61 6v93H0Z"/>
    </g>
    <g stroke="#2e1816" stroke-linecap="round" stroke-width="2.7" fill="none"><path d="M241 139q7 0 12 6 4-8 13-9m-35-8q6-1 8 4 4-4 8-4m239 44q6-1 10 3 3-6 9-7"/></g>
    <path stroke="#dba560" stroke-width="1.6" fill="none" d="m16 39 24-23h680l24 23v237l-24 23H40l-24-23z" opacity=".55"/>
  </svg>`;
}
