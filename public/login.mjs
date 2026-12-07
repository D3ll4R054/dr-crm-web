import {api,auth} from './local.mjs';
const status=document.getElementById('login-status'),form=document.getElementById('login-local');
async function abrir(usuario){auth.currentUser=usuario;if(usuario){status.textContent='Carregando agência…';await import('./crm.mjs')}else status.textContent=''}
form.onsubmit=async e=>{e.preventDefault();const botao=form.querySelector('button');botao.disabled=true;
 try{await abrir(await api('login',Object.fromEntries(new FormData(form))));form.reset()}
 catch(err){status.textContent=err.message}finally{botao.disabled=false}};
try{await abrir(await api('session'))}catch(e){status.textContent=e.message}
