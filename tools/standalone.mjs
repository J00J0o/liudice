// Assemble a no-install file for file:// use. No npm modules, eval or network.
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const read=p=>fs.readFileSync('public/'+p,'utf8');
const pack=name=>{
  const src=read('js/'+name+'.js').replace("import('./decoder.js')","Promise.resolve(lib.decoder)");
  const names=[...src.matchAll(/^export (?:const|(?:async )?function|class) (\w+)/gm)].map(m=>m[1]);
  const body=src.replace(/^export /gm,'').replace(/^import\s*(\{[^\n]+\})\s*from\s*'\.\/(\w+)\.js';/gm,'const $1=lib.$2;');
  return 'lib.'+name+'=(()=>{\n'+body+'\nreturn {'+names.join(',')+'};})();\n';
};
const js=['scoring','engine','signal','peer','qr','decoder','scanner','marks','rigid','motion','prepare','atelier','table','passplay','app'].map(pack).join('\n');
const worker='const lib={};\n'+['rigid','motion','solver'].map(pack).join('\n');
const html=read('index.html')
  .replace('</head>',()=>'<script id="dice-worker" type="text/plain">\n'+worker.replace(/<\/script/gi,'<\\/script')+'</script>\n</head>')
  .replace('<html ','<html data-standalone ')
  .replace(/\s*<link rel="modulepreload"[^>]+>/g,'')
  .replace('/favicon.svg','data:image/svg+xml;base64,'+Buffer.from(read('favicon.svg')).toString('base64'))
  .replace(/<link rel="stylesheet"[^>]+>/,()=>'<style>\n'+read('css/style.css')+'</style>')
  .replace(/<script>[\s\S]*<\/script>/,()=>'<script>\n(()=>{"use strict";const lib={};\n'+js.replace(/<\/script/gi,'<\\/script')+'})();\n</script>');
// License copy for distributions of play.html without its source directory.
const legal=fs.readFileSync('THIRD-PARTY.txt','utf8').replace(/--/g,'- -');
fs.writeFileSync('play.html',html+'\n<!--\n'+legal+'\n-->\n');
console.log('play.html', fs.statSync('play.html').size,'bytes');

// The optional add-to-home-screen entry is separate from play.html, which
// never requests a manifest or a service worker and always works as one file.
const mobileTags=`<link rel="manifest" href="./saloon.webmanifest">
  <link rel="apple-touch-icon" href="./saloon-180.png">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="落日骰馆">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`;
const offlineCache=`<script>
if(location.protocol!=='file:'&&window.isSecureContext&&'serviceWorker' in navigator){
  window.addEventListener('load',async()=>{
    try{
      await navigator.serviceWorker.register('./sw.js',{scope:'./'});
      const registration=await navigator.serviceWorker.ready;
      if(registration.active)document.documentElement.dataset.cached='ready';
    }catch{document.documentElement.dataset.cached='unavailable';}
  });
}
</script>`;
const phoneEntry=fs.readFileSync('play.html','utf8').replace('</head>',()=>mobileTags+'\n</head>').replace('</body>',()=>offlineCache+'\n</body>');
fs.writeFileSync('phone/index.html',phoneEntry);


// Portable private-Wi-Fi service. Same scoreExact() as public JS for every
// possible unordered selection, 1 through 6 dice (923 keys, including zeroes).
import {gzipSync} from 'node:zlib';
import {scoreExact} from '../public/js/scoring.js';
const scores={};
function combinations(sequence=[],lo=1){
  if(sequence.length)scores[sequence.join('')]=scoreExact(sequence);
  if(sequence.length===6)return;
  for(let i=lo;i<=6;i++)combinations([...sequence,i],i);
}
combinations();
if(Object.keys(scores).length!==923)throw Error('incomplete scoring table');
const page=fs.readFileSync('play.html','utf8').replace('<html data-standalone ','<html ');
const assets=gzipSync(JSON.stringify({page,scores}),{level:9}).toString('base64').match(/.{1,100}/g).join('\n');
const template=fs.readFileSync('tools/lan.py','utf8');
fs.writeFileSync('phone/Lan.py',template.replace('# Generated game resources.',()=> 'ASSETS = b"""\n'+assets+'\n"""\n\n# Generated game resources.'));
console.log('phone/Lan.py',fs.statSync('phone/Lan.py').size,'bytes');
