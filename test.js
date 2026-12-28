import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

test('restaurant API and administration', async () => {
  const dir=await mkdtemp(path.join(tmpdir(),'terra-test-'));
  const child=spawn(process.execPath,['server.js'],{
    cwd:path.dirname(fileURLToPath(import.meta.url)),
    env:{...process.env,PORT:'0',HOST:'127.0.0.1',DATA_DIR:dir,ADMIN_TOKEN:'test-secret',RESTAURANT_TZ:'Asia/Bishkek'},
    stdio:['ignore','pipe','pipe']
  });
  try {
    const port=await new Promise((resolve,reject)=>{
      let output='';
      child.stdout.on('data',chunk=>{output+=chunk; const m=output.match(/localhost:(\d+)/); if(m) resolve(m[1]);});
      child.once('error',reject); child.once('exit',code=>reject(new Error('Server exited: '+code)));
    });
    const base='http://127.0.0.1:'+port;
    const request=async (url,data,token,method='POST')=>{
      const r=await fetch(base+url,{method:data===undefined?'GET':method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})});
      return {status:r.status,body:await r.json()};
    };
    assert.equal((await fetch(base)).status,200);
    const menu=await request('/api/menu'); assert.ok(menu.body.menu.length>=6);
    const person={name:'Тест',phone:'+996555123456'};
    assert.equal((await request('/api/orders',{...person,method:'pickup',items:[{id:'bad',quantity:1}]})).status,400);
    const order=await request('/api/orders',{...person,method:'delivery',address:'Бишкек, улица 123',items:[{id:'salad',quantity:2,price:1}]});
    assert.equal(order.status,201); assert.equal(order.body.total,1130);
    const pickup=await request('/api/orders',{...person,method:'pickup',items:[{id:'pasta',quantity:1}]});
    assert.equal(pickup.body.total,560);
    const tomorrow=new Date(menu.body.now.slice(0,10)+'T12:00:00Z'); tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
    const reservation={...person,date:tomorrow.toISOString().slice(0,10),time:'18:00',guests:12};
    assert.equal((await request('/api/reservations',reservation)).status,201);
    assert.equal((await request('/api/reservations',reservation)).status,201);
    assert.equal((await request('/api/reservations',reservation)).status,409);
    assert.equal((await request('/api/reservations',{...reservation,time:'18:15'})).status,400);
    assert.equal((await request('/api/inquiries',{...person,message:'Вопрос о меню'})).status,201);
    assert.equal((await request('/api/admin/requests')).status,401);
    const list=await request('/api/admin/requests',undefined,'test-secret'); assert.equal(list.body.length,5);
    assert.equal((await request('/api/admin/requests/'+order.body.id,{status:'confirmed'},'test-secret','PATCH')).status,200);
    const updated=await request('/api/admin/requests',undefined,'test-secret');
    assert.equal(updated.body.find(r=>r.id===order.body.id).status,'confirmed');
  } finally {
    if(child.exitCode===null) { child.kill(); await once(child,'exit'); }
    await rm(dir,{recursive:true,force:true});
  }
});
