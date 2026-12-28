import { execFile } from 'node:child_process';
const url='http://127.0.0.1:3000';
async function ready() {
  try {
    const r=await fetch(url+'/api/menu',{signal:AbortSignal.timeout(1500)});
    const data=await r.json();
    return r.ok && Array.isArray(data.menu) && data.menu.some(d=>d.id==='salad');
  } catch { return false; }
}
function open() {
  console.log('Сайт: '+url);
  if(process.platform==='win32') execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],err=>{
    if(err) console.error('Откройте адрес вручную: '+url);
  });
  else console.log('Откройте адрес в браузере.');
}
process.env.HOST='127.0.0.1';
process.env.PORT='3000';
if(await ready()) {
  open();
} else {
  await import('./server.js');
  for(let i=0;i<30;i++) {
    if(await ready()) { open(); break; }
    await new Promise(resolve=>setTimeout(resolve,200));
  }
}
