import { readFileSync, writeFileSync } from 'node:fs'
import { buildApp } from '../src/app.js'
import { settings } from '../src/config.js'
import { businessSections } from '../src/business/management.js'
import { sections } from '../src/management.js'

const cfg = settings()
if (cfg.dbName !== 'admin_v2_test') throw Error('只能使用测试环境')
const app = await buildApp(cfg)
await app.ready()
const modules: Record<string, string> = { events: 'realtime', identity: 'profile' }
const aliases: Record<string, string> = {
  '/auth/phone/register': '/auth/register',
  '/auth/me': '/users/me',
  '/auth/phone/login': '/auth/login',
  '/auth/phone/password-login': '/auth/login',
  '/auth/phone/password-register': '/auth/register',
}
const lines = [
  '# 接口迁移核对表',
  '',
  '按测试实例实际注册的方法和路径核对。路径匹配只说明入口已注册，业务回归范围见 [本地验收](../business.md)。后台列是对应管理入口，合并项不表示管理操作逐项等价。',
  '',
  '模块 | V1 | V2 | 核对结果',
  '--- | --- | --- | ---',
]
for (const section of ['client', 'admin']) {
  for (const line of readFileSync('docs/inventory/' + section + '.md', 'utf8').split('\n')) {
    const m = line.match(/^(\w+) \| (\w+) \| `([^`]+)`/)
    if (!m) continue
    const [, domain, method, url] = m
    let path = url.replace('/api/v1', '')
    let target = '/api/v2' + (aliases[path] || path)
    let result = aliases[path] ? '合并账号接口' : '已注册'
    if (section === 'admin') {
      let key = modules[domain] || domain
      if (url.includes('/push')) key = 'push'
      if (url.includes('/activities')) key = 'activities'
      if (url.includes('business-fees')) key = 'listFee'
      target = sections[key] ? '/admin/manage/' + key : '/admin/apps'
      result = businessSections[key] ? '合并至业务管理页' : '合并至平台或账号页'
      if (/seed-runs|resource-passwords|batch-delete|deletions/.test(url)) {
        target = '—'
        result = '不开放旧批处理、资源密码及通用删除'
      }
    } else if (path === '/wallet/purchases' || path === '/resource-passwords') {
      target = '—'
      result = path === '/wallet/purchases' ? '移除未验单直充' : '不下发资源密码'
    } else if (!app.hasRoute({ method, url: target })) {
      result = '需核对'
      console.log(method, target)
    }
    lines.push([domain, method + ' `' + url + '`', '`' + target + '`', result].join(' | '))
  }
}
writeFileSync('docs/inventory/v2-routes.md', lines.join('\n') + '\n')
await app.close()
