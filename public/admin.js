const $=s=>document.querySelector(s);
let token='';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const statuses={new:'New',confirmed:'Confirmed',completed:'Completed',cancelled:'Cancelled'};
async function request(url,options={}) {
  const r=await fetch(url,{...options,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}});
  const data=await r.json(); if(!r.ok) throw new Error(data.error||'Request failed'); return data;
}
async function refresh() {
  try {
    const rows=await request('/api/admin/requests');
    $('#login').hidden=true; $('#admin-tools').hidden=false; $('#admin-error').textContent='';
    $('#requests').innerHTML=rows.length?rows.map(r=>{
      const p=r.payload;
      let detail='';
      if(r.kind==='order') detail=(p.method==='delivery'?'Delivery · '+p.address:'Pickup')+'\n'+p.items.map(i=>i.name+' × '+i.quantity).join(', ')+'\nTotal: '+(p.currency==='USD'?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(p.total):new Intl.NumberFormat('en-US').format(p.total)+' som');
      if(r.kind==='reservation') detail=p.date+' · '+p.time+' · guests: '+p.guests;
      if(r.kind==='inquiry') detail=p.message;
      return '<article class="dish-card" style="padding:18px"><strong>#'+r.id+' · '+({order:'Order',reservation:'Reservation',inquiry:'Inquiry'}[r.kind])+'</strong>'+
        '<small>'+esc(r.created_at)+' UTC</small><p>'+esc(p.name)+' · '+esc(p.phone)+'</p><p style="white-space:pre-wrap">'+esc(detail)+'\n'+esc(p.comment)+'</p>'+
        '<label class="field">Status<select data-id="'+r.id+'">'+Object.entries(statuses).map(([k,v])=>'<option value="'+k+'" '+(r.status===k?'selected':'')+'>'+v+'</option>').join('')+'</select></label></article>';
    }).join(''):'<p>No requests yet.</p>';
  } catch(e) { $('#admin-error').textContent=e.message; }
}
$('#login').onsubmit=e=>{e.preventDefault(); token=new FormData(e.target).get('token'); refresh();};
$('#refresh').onclick=refresh;
$('#logout').onclick=()=>{token='';$('#login').reset();$('#login').hidden=false;$('#admin-tools').hidden=true;$('#requests').innerHTML='';$('#admin-error').textContent='';};
$('#requests').onchange=async e=>{
  if(!e.target.dataset.id) return;
  try { await request('/api/admin/requests/'+e.target.dataset.id,{method:'PATCH',body:JSON.stringify({status:e.target.value})}); $('#admin-error').textContent=''; }
  catch(err) { await refresh(); $('#admin-error').textContent=err.message; }
};
