const $ = s => document.querySelector(s);
const icon = name => '<svg class="icon" aria-hidden="true"><use href="#'+name+'"/></svg>';
const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = n => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n);
let menu=[], categories=[], active='all', now='', deliveryFee=0, cart={}, view='', toastTimer, currentUser=null;
try { const saved=JSON.parse(localStorage.getItem('terra-cart')||'{}'); if (saved && typeof saved==='object' && !Array.isArray(saved)) cart=saved; } catch {}
const dialog=$('#dialog'), content=$('#dialog-content');
async function api(url, data) {
  const res=await fetch(url,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const result=await res.json();
  if (!res.ok) throw new Error(result.error||'The request could not be completed.');
  return result;
}
function notify(message) {
  const t=$('#toast'); t.textContent=message; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.classList.remove('show'),2200);
}
function persist() {
  try { localStorage.setItem('terra-cart',JSON.stringify(cart)); } catch {}
  $('#cart-count').textContent=Object.values(cart).reduce((a,b)=>a+b,0);
}
function renderCategories() {
  $('#categories').innerHTML=categories.map(c=>'<button class="category '+(c.id===active?'active':'')+'" data-category="'+esc(c.id)+'" aria-pressed="'+(c.id===active)+'">'+esc(c.name)+'</button>').join('');
}
function renderMenu() {
  renderCategories();
  $('#dish-grid').innerHTML=menu.filter(d=>active==='all'||d.category===active).map(d=>
    '<article class="dish-card"><div class="dish-image"><img src="/images/'+esc(d.image)+'" alt="'+esc(d.name)+'" loading="lazy">'+
    (d.tag?'<span class="dish-tag">'+esc(d.tag)+'</span>':'')+'</div><div class="dish-body"><h3>'+esc(d.name)+'</h3><p>'+esc(d.description)+'</p>'+
    '<div class="dish-bottom"><span><span class="price">'+money(d.price)+'</span><span class="weight">'+esc(d.weight)+'</span></span>'+
    '<button class="add-button" data-add="'+esc(d.id)+'" aria-label="Add '+esc(d.name)+' to cart">'+icon('plus')+'</button></div></div></article>'
  ).join('');
}
function change(id,delta) {
  if (!menu.some(d=>d.id===id)) return;
  const q=(cart[id]||0)+delta;
  if (q<=0) delete cart[id]; else cart[id]=Math.min(20,q);
  persist();
}
function show(title,html,mode) {
  view=mode; $('#dialog-title').textContent=title; content.innerHTML=html;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop=0;
}
function lines() {
  return Object.entries(cart).map(([id,quantity])=>({dish:menu.find(d=>d.id===id),quantity})).filter(i=>i.dish);
}
function subtotal() { return lines().reduce((s,i)=>s+i.dish.price*i.quantity,0); }
function cartView() {
  const items=lines();
  if (!items.length) {
    show('Your cart','<div class="receipt"><p class="empty">Your cart is empty. Choose something from the menu.</p><button class="button dark full" data-action="menu">Browse the menu</button></div>','cart'); return;
  }
  show('Your cart',items.map(({dish:d,quantity:q})=>
    '<div class="cart-line"><img src="/images/'+esc(d.image)+'" alt=""><div class="line-name">'+esc(d.name)+'<small>'+money(d.price*q)+'</small></div>'+
    '<div class="stepper"><button data-minus="'+esc(d.id)+'" aria-label="Remove one">−</button><span>'+q+'</span><button data-add="'+esc(d.id)+'" aria-label="Add one">+</button></div></div>'
  ).join('')+'<div class="cart-total"><span>Items</span><span>'+money(subtotal())+'</span></div><button class="button dark full" data-action="checkout">Continue to checkout '+icon('arrow')+'</button>','cart');
}
const field = (label,name,type='text',extra='') => '<label class="field">'+label+'<input name="'+name+'" type="'+type+'" required '+extra+'></label>';
const person = () => field('Your name','name','text','minlength="2" maxlength="80" autocomplete="name"')+
  field('Phone number','phone','tel','minlength="7" maxlength="25" autocomplete="tel" placeholder="+996 …"');
const note = () => '<label class="field">Note (optional)<textarea name="comment" maxlength="500" rows="2"></textarea></label>';
const form = (kind,html,button) => '<form class="form" data-kind="'+kind+'">'+html+'<div class="form-error" role="alert" hidden></div><button class="button dark" type="submit">'+button+' '+icon('arrow')+'</button></form>';
function checkout() {
  if (!lines().length) return cartView();
  show('Checkout',form('orders',
    '<label class="field">Fulfilment<select name="method"><option value="delivery">Delivery · '+money(deliveryFee)+'</option><option value="pickup">Pickup · free</option></select></label>'+
    field('Delivery address','address','text','minlength="8" maxlength="250" autocomplete="street-address"')+person()+note()+
    '<div class="cart-total"><span>Total</span><span id="checkout-total">'+money(subtotal()+deliveryFee)+'</span></div>'+
    '<p class="form-note">Pay on delivery. We will contact you to confirm your order.</p>','Place order'),'checkout');
}
function reservation() {
  const date=now.slice(0,10);
  const max=new Date(date+'T12:00:00Z'); max.setUTCDate(max.getUTCDate()+60);
  let times='';
  for(let m=600;m<=1290;m+=30) { const t=String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0'); times+='<option value="'+t+'">'+t+'</option>'; }
  show('Book a table',form('reservations',
    '<p class="form-note">Send a request and we will get in touch to confirm.</p>'+
    '<div class="field-row">'+field('Date','date','date','min="'+date+'" max="'+max.toISOString().slice(0,10)+'" value="'+date+'"')+
    '<label class="field">Time<select name="time" required>'+times+'</select></label></div>'+
    '<label class="field">Guests<select name="guests">'+Array.from({length:12},(_,i)=>'<option '+(i===1?'selected':'')+'>'+(i+1)+'</option>').join('')+'</select></label>'+
    person()+note(),'Send reservation request'),'reservation');
}
function inquiry() {
  show('Contact us',form('inquiries',person()+'<label class="field">Message<textarea name="message" required minlength="5" maxlength="2000" rows="4"></textarea></label>','Send message'),'inquiry');
}
function updateAccountButton() { $('#open-account').textContent=currentUser?currentUser.name:'Sign in'; }
function accountView() {
  if (currentUser) {
    show('My account','<div class="receipt"><p><strong>'+esc(currentUser.name)+'</strong></p><p>'+esc(currentUser.email)+'</p>'+(currentUser.phone?'<p>'+esc(currentUser.phone)+'</p>':'')+'<button class="button outline full" data-action="logout">Sign out</button></div>','account');
    return;
  }
  show('Sign in',form('login',field('Email','email','email','autocomplete="email"')+field('Password','password','password','autocomplete="current-password"'),'Sign in')+'<p class="form-note">New to Terra? <button class="text-button" type="button" data-action="register">Create an account</button></p>','account');
}
function registerView() {
  show('Create an account',form('register',field('Name','name','text','minlength="2" maxlength="80" autocomplete="name"')+field('Email','email','email','maxlength="254" autocomplete="email"')+'<label class="field">Phone (optional)<input name="phone" type="tel" maxlength="25" autocomplete="tel" placeholder="+996 …"></label>'+field('Password (10 characters or more)','password','password','minlength="10" maxlength="128" autocomplete="new-password"'),'Create account')+'<p class="form-note">Already have an account? <button class="text-button" type="button" data-action="login">Sign in</button></p>','account');
}
function receipt(kind,result) {
  const title=kind==='orders'?'Order placed':kind==='reservations'?'Reservation request sent':'Message sent';
  show(title,'<div class="receipt"><p>Reference #'+esc(result.id)+'. We will contact you using the details you provided.</p>'+
    (kind==='orders'?'<div class="cart-total"><span>Total</span><span>'+money(result.total)+'</span></div>':'')+
    '<button class="button dark full" data-action="close">Done</button></div>','receipt');
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button,a'); if (!b) return;
  if (b.dataset.category) { active=b.dataset.category; renderMenu(); return; }
  if (b.dataset.add) { change(b.dataset.add,1); if(view==='cart'&&dialog.open) cartView(); else notify('Added to cart'); return; }
  if (b.dataset.minus) { change(b.dataset.minus,-1); cartView(); return; }
  if (b.id==='open-cart') { cartView(); return; }
  if (b.id==='open-account') { accountView(); return; }
  if (b.dataset.action==='register') { registerView(); return; }
  if (b.dataset.action==='login') { accountView(); return; }
  if (b.dataset.action==='logout') { api('/api/auth/logout',{}).then(()=>{currentUser=null;updateAccountButton();accountView();}).catch(err=>notify(err.message)); return; }
  if (b.id==='close-dialog' || b.dataset.action==='close') { dialog.close(); return; }
  if (b.dataset.action==='checkout') { checkout(); return; }
  if (b.dataset.action==='menu') { dialog.close(); $('#menu').scrollIntoView(); return; }
  if (b.dataset.dialog==='reservation') { reservation(); return; }
  if (b.dataset.dialog==='inquiry') { inquiry(); return; }
  if (b.dataset.dialog==='order') { cartView(); return; }
  if (b.id==='mobile-toggle') {
    const open=$('#navigation').classList.toggle('open'); b.setAttribute('aria-expanded',String(open)); return;
  }
  if (b.closest('#navigation')) { $('#navigation').classList.remove('open'); $('#mobile-toggle').setAttribute('aria-expanded','false'); }
});
content.addEventListener('change',e=>{
  if (e.target.name==='method') {
    const input=content.querySelector('[name=address]'), label=input.closest('label'), delivery=e.target.value==='delivery';
    input.required=delivery; label.hidden=!delivery; $('#checkout-total').textContent=money(subtotal()+(delivery?deliveryFee:0));
  }
});
content.addEventListener('submit',async e=>{
  e.preventDefault(); const f=e.target, kind=f.dataset.kind; if (!kind) return;
  const submit=f.querySelector('[type=submit]'), error=f.querySelector('.form-error');
  const data=Object.fromEntries(new FormData(f));
  if (kind==='login'||kind==='register') {
    submit.disabled=true; error.hidden=true;
    try { const result=await api('/api/auth/'+kind,data); currentUser=result.user; updateAccountButton(); accountView(); }
    catch(err) { error.textContent=err.message; error.hidden=false; submit.disabled=false; }
    return;
  }
  if (kind==='orders') data.items=lines().map(i=>({id:i.dish.id,quantity:i.quantity}));
  submit.disabled=true; error.hidden=true;
  try {
    const result=await api('/api/'+kind,data);
    if (kind==='orders') { cart={}; persist(); }
    receipt(kind,result);
  } catch(err) { error.textContent=err.message; error.hidden=false; submit.disabled=false; }
});
dialog.addEventListener('click',e=>{ if (e.target===dialog) { const r=dialog.getBoundingClientRect(); if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) dialog.close(); } });
dialog.addEventListener('close',()=>{view='';});
async function init() {
  try {
    const auth=await api('/api/auth/me'); currentUser=auth.user; updateAccountButton();
    const data=await api('/api/menu'); menu=data.menu; categories=data.categories; now=data.now; deliveryFee=data.deliveryFee;
    cart=Object.fromEntries(Object.entries(cart).filter(([id,q])=>menu.some(d=>d.id===id)&&Number.isInteger(q)&&q>0&&q<=20));
    persist(); renderMenu();
  } catch {
    $('#dish-grid').innerHTML=''; $('#menu-error').hidden=false;
    $('#menu-error').innerHTML='<p>We couldn’t load the menu. <button class="button dark" id="retry">Try again</button></p>';
    $('#retry').onclick=()=>location.reload();
  }
}
init();
