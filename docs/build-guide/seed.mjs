// 在本地生成测试专用的两套应用和一个管理员，输出文件禁止分发。
import { randomBytes, randomUUID, createHash, scryptSync } from 'node:crypto'
import { writeFileSync, mkdirSync } from 'node:fs'
const dir = process.argv[2]
if (!dir) throw Error('请指定一个尚不存在的输出目录')
mkdirSync(dir, { mode: 0o700 })
const random = () => randomBytes(32).toString('base64url')
const digest = value => createHash('sha256').update(value).digest('hex')
const admin = randomUUID()
const email = 'owner-' + admin.slice(0, 8) + '@example.test'
const password = random()
const salt = random()
const hash = salt + ':' + scryptSync(password, salt, 64).toString('hex')
const env = ['ADMIN_EMAIL=' + email, 'ADMIN_PASSWORD=' + password]
const sql = ['SET NAMES utf8mb4;', 'START TRANSACTION;',
  "INSERT INTO Admin(id,email,passwordHash,role) VALUES ('"+admin+"','"+email+"','"+hash+"','PLATFORM');"]
for (const tag of ['A','B']) {
  const id = randomUUID()
  const publicId = 'demo-' + tag + '-' + id.slice(0,8)
  const key = random()
  env.push('APP_ID_' + tag + '=' + publicId, 'APP_KEY_' + tag + '=' + key)
  const rules = {profile:'all',social:tag==='A'?'hybrid':'request',direct:'friends',groups:'invite',media:'all',realtime:'on',wallet:'on',places:'all'}
  const features = Object.entries(rules).map(([key,value])=>({key,enabled:true,config:{value}}))
  const snapshot = {name:publicId,locale:'zh-CN',features,navigation:[]}
  sql.push(
    "INSERT INTO App(id,publicId,name,locale,navigation) VALUES ('"+id+"','"+publicId+"','"+publicId+"','zh-CN',JSON_ARRAY());",
    "INSERT INTO AppKey(id,appId,keyHash,prefix) VALUES (UUID(),'"+id+"','"+digest(key)+"','"+key.slice(0,10)+"');",
    "INSERT INTO Membership(appId,adminId,role) VALUES ('"+id+"','"+admin+"','owner');",
    "INSERT INTO AppConfigRevision(appId,revision,snapshot,adminId) VALUES ('"+id+"',1,'"+JSON.stringify(snapshot)+"','"+admin+"');"
  )
  for (const item of features) {
    sql.push("INSERT INTO AppFeature(appId,`key`,enabled,config) VALUES ('"+id+"','"+item.key+"',1,'"+JSON.stringify(item.config)+"');")
  }
}
sql.push('COMMIT;')
writeFileSync(dir+'/seed.sql',sql.join('\n')+'\n',{mode:0o600,flag:'wx'})
writeFileSync(dir+'/demo.env',env.join('\n')+'\n',{mode:0o600,flag:'wx'})
console.log('已生成测试数据脚本和 demo.env。密钥仅保存在输出目录。')
