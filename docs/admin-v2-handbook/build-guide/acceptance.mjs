// 仅面向本机一次性测试环境。每次会创建独立测试用户和业务数据。
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
const env=process.env
const base=new URL(env.BASE_URL||'http://127.0.0.1:33990/api/v2/')
assert.equal(base.hostname,'127.0.0.1')
assert.equal(base.pathname,'/api/v2/')
assert.equal(base.protocol,'http:')
for(const tag of ['A','B']){
  assert.ok(env['APP_ID_'+tag]?.startsWith('demo-'+tag+'-'))
  assert.ok(env['APP_KEY_'+tag])
}
let checks=0
async function api(tag,method,path,body,status,token){
  const headers={'X-App-Id':env['APP_ID_'+tag],'X-App-Key':env['APP_KEY_'+tag]}
  if(token)headers.Authorization='Bearer '+token
  if(body!==undefined)headers['Content-Type']='application/json'
  const response=await fetch(new URL(path,base),{method,headers,body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)})
  const result=await response.json()
  assert.ok([status].flat().includes(response.status),method+' '+path+' 期望 '+status+' 实际 '+response.status+' '+(result.error?.code||''))
  checks++
  return result.data
}
const run=randomUUID().slice(0,8)
async function register(name,tag='A'){
  const user=await api(tag,'POST','auth/register',{email:name+run+'@example.test',password:randomBytes(18).toString('hex'),displayName:name},201)
  assert.ok(user.user.id && user.refreshToken && user.accessToken)
  return {...user,id:user.user.id}
}
assert.equal((await api('A','GET','bootstrap',undefined,200)).rules.social,'hybrid')
assert.equal((await api('B','GET','bootstrap',undefined,200)).rules.social,'request')
const a=await register('Alice'),b=await register('Bob'),c=await register('Carol')
await register('Alice','B')
await api('B','GET','users/me',undefined,401,a.accessToken)
const call=(u,method,path,body,status=200)=>api('A',method,path,body,status,u.accessToken)
await call(a,'POST','onboarding/complete',{revision:0,displayName:'Alice',interestIds:[]})
await call(a,'PUT','users/'+b.id+'/follow',{})
await call(a,'POST','conversations',{userId:b.id},403)
await call(b,'PUT','users/'+a.id+'/follow',{})
assert.ok((await call(a,'GET','users/me/friends')).some(u=>u.id===b.id))
const chat=await call(a,'POST','conversations',{userId:b.id},201)
const path='conversations/'+chat.id+'/messages'
const msg={type:'text',body:'hello',externalId:randomUUID()}
const sent=await call(a,'POST',path,msg,201)
const replay=await call(a,'POST',path,msg)
assert.ok(sent.id && replay.id===sent.id)
await call(a,'POST',path,{...msg,body:'changed'},409)
assert.equal((await call(b,'GET',path)).length,1)
const request=await call(a,'POST','users/'+c.id+'/requests',{message:'hi'},201)
await call(c,'POST','users/me/requests/'+request.id+'/accept',{})
const form={requestId:randomUUID(),name:'Demo',memberIds:[b.id,c.id]}
const group=await call(a,'POST','groups',form,201)
assert.equal((await call(a,'POST','groups',form)).groupId,group.groupId)
const groupPath='groups/'+group.groupId+'/messages'
const text={externalId:randomUUID(),text:'hello group'}
await call(a,'POST',groupPath,text,201)
await call(a,'POST',groupPath,text)
if (process.argv.includes('--race')) {
  // 两个请求同时发起，先返回的未必是首次写入。
  const concurrent = {...msg, externalId:randomUUID(), body:'parallel'}
  const results = await Promise.all([1,2].map(()=>call(a,'POST',path,concurrent,[200,201])))
  assert.ok(results[0].id && results[0].id===results[1].id)
  const history=await call(b,'GET',path)
  assert.equal(history.filter(row=>row.id===results[0].id).length,1)
}
await call(a,'DELETE','users/'+b.id+'/follow')
await call(a,'POST',path,{body:'denied',externalId:randomUUID()},403)
assert.equal((await call(b,'GET',path)).length,process.argv.includes('--race') ? 2 : 1)
const renew={refreshToken:a.refreshToken}
const refreshed=await api('A','POST','auth/refresh',renew,200)
await api('A','POST','auth/refresh',renew,401)
await call(a,'GET','users/me',undefined,401)
assert.equal((await api('A','GET','users/me',undefined,200,refreshed.accessToken)).id,a.id)
console.log('验收通过，共 '+checks+' 次请求。')
