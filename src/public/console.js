// 在提交前指出缺失的依赖，避免用户往返填写表单。
for (const form of document.forms) {
  const flags = [...form.querySelectorAll('input[name="features"]')]
  if (flags.length) {
    form.addEventListener('change', () => {
      for (const flag of flags) {
        const missing = flag.dataset.needs
          .split(',')
          .filter((key) => {
            const dependency = flags.find((other) => other.value === key)
            if (!key || dependency?.checked) return false
            // 保留未补齐新依赖的旧组合，与服务端发布检查一致。
            return !flag.defaultChecked || dependency?.defaultChecked
          })
        flag.setCustomValidity(flag.checked && missing.length ? '请先勾选该功能下方列出的依赖项' : '')
      }
    })
  }
  const scope = form.elements.namedItem('scope')
  const role = form.elements.namedItem('role')
  if (scope && role) {
    const modules = form.querySelector('details')
    scope.addEventListener('change', () => {
      modules.open = scope.value === 'custom'
    })
    modules.addEventListener('change', () => {
      scope.value = 'custom'
    })
    function updateScope() {
      scope.disabled = role.value === 'owner' || role.value === 'remove'
      modules.hidden = scope.disabled
    }
    role.addEventListener('change', updateScope)
    updateScope()
  }
}

function button(label, style = '') {
  const control = document.createElement('button')
  control.type = 'button'
  control.textContent = label
  control.className = style
  return control
}

const sidebar = document.querySelector('#sidebar')
const toggle = document.querySelector('#toggle-menu')
const mobile = matchMedia('(max-width: 800px)')
function setMenu(open) {
  document.body.classList.toggle('nav-open', open)
  toggle.setAttribute('aria-expanded', String(open))
  sidebar.inert = !open
}
setMenu(!mobile.matches)
mobile.addEventListener('change', () => setMenu(!mobile.matches))
toggle.onclick = () => setMenu(sidebar.inert)
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && mobile.matches && !document.querySelector('dialog[open]')) setMenu(false)
})
document.addEventListener('click', (event) => {
  if (mobile.matches && !sidebar.contains(event.target) && !toggle.contains(event.target)) setMenu(false)
})
sidebar.querySelector('.current')?.scrollIntoView({ block: 'nearest' })

// 直接移动服务端表单，保留权限字段、校验逻辑和提交地址。
for (const entry of document.querySelectorAll('.tools > details, .actions > details')) {
  const summary = entry.querySelector('summary')
  const trigger = button(summary.textContent, entry.className)
  trigger.setAttribute('aria-haspopup', 'dialog')
  const dialog = document.createElement('dialog')
  dialog.className = entry.className
  dialog.setAttribute('aria-label', summary.textContent)
  const header = document.createElement('div')
  header.className = 'bar'
  const title = document.createElement('h2')
  title.textContent = summary.textContent
  const close = button('×', 'icon')
  close.setAttribute('aria-label', '关闭')
  header.append(title, close)
  summary.remove()
  const content = document.createElement('div')
  content.className = 'dialog-content'
  content.append(...entry.childNodes)
  for (const body of content.querySelectorAll('tbody')) {
    if (!body.rows.length) {
      const cell = body.insertRow().insertCell()
      cell.colSpan = body.closest('table').tHead.rows[0].cells.length
      cell.className = 'no-data'
      cell.textContent = '暂无数据'
    }
  }
  dialog.append(header, content)
  entry.replaceWith(trigger)
  document.body.append(dialog)
  trigger.onclick = () => dialog.showModal()
  if (content.querySelector('[data-reopen]')) dialog.showModal()
  close.onclick = () => dialog.close()
  dialog.onclose = () => {
    if (content.querySelector('[data-reopen]')) {
      const url = new URL(location.href)
      for (const key of ['table', 'subQ', 'subStatus', 'subPage', 'subSize']) url.searchParams.delete(key)
      history.replaceState(null, '', url)
    }
    for (const input of dialog.querySelectorAll('[type=password]')) input.value = ''
    if (dialog.classList.contains('danger')) dialog.querySelector('form').reset()
  }
}

function utility(label, path) {
  const control = button('', 'icon')
  control.title = label
  control.setAttribute('aria-label', label)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  const line = document.createElementNS(svg.namespaceURI, 'path')
  line.setAttribute('d', path)
  svg.append(line)
  control.append(svg)
  return control
}

for (const table of document.querySelectorAll('.table-wrap > table:not(.nav-edit)')) {
  const panel = table.closest('.panel')
  const tools = panel.querySelector('.tools')
  const blank = table.querySelector('.blank')
  const hint = blank?.textContent || '暂无数据'
  blank?.closest('tr').remove()
  const groups = [...table.tBodies].map((body) => ({
    branch: body.querySelector('.branch button'),
    rows: [...body.querySelectorAll('tr:not(.branch)')],
  }))
  const rows = groups.flatMap((group) => group.rows)
  const empty = table.createTBody().insertRow().insertCell()
  empty.colSpan = table.tHead.rows[0].cells.length
  empty.className = 'no-data'
  empty.hidden = Boolean(rows.length)
  empty.textContent = hint
  const expand = tools.querySelector('[data-expand]')
  function setExpanded(group, open) {
    group.branch.setAttribute('aria-expanded', String(open))
    for (const row of group.rows) row.hidden = !open
    expand.textContent = groups.some((item) => item.branch.getAttribute('aria-expanded') === 'true')
      ? '全部收起'
      : '全部展开'
  }
  if (expand) {
    expand.disabled = !groups.length
    for (const group of groups) {
      group.branch.onclick = () => setExpanded(group, group.branch.getAttribute('aria-expanded') !== 'true')
    }
    expand.onclick = () => {
      const open = !groups.some((item) => item.branch.getAttribute('aria-expanded') === 'true')
      for (const group of groups) setExpanded(group, open)
    }
  }
  const search = panel.querySelector('.search')
  const actions = document.createElement('div')
  actions.className = 'utilities'
  const hide = utility('显示或隐藏筛选', 'M16 16l5 5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0')
  hide.onclick = () => {
    search.hidden = !search.hidden
  }
  const refresh = utility('刷新列表', 'M21 4v6h-6M20 10A8 8 0 1 0 19 17')
  refresh.onclick = () => location.reload()
  actions.append(hide, refresh)
  tools.append(actions)
}

for (const pager of document.querySelectorAll('form.pager')) {
  pager.querySelector('select').onchange = () => {
    pager.querySelector('input[type=number]').value = '1'
    pager.requestSubmit()
  }
}

// 下拉框保留选择，以完整 ID 提交，按昵称或账号搜索同名用户。
for (const input of document.querySelectorAll('input[name=userId],input[name=otherId]')) {
  if (input.type === 'hidden') continue
  const form = input.form
  const box = document.createElement('div')
  box.className = 'person-picker'
  const search = document.createElement('input')
  search.type = 'search'
  search.placeholder =
    input.dataset.scope && form.elements.resource?.value === 'messages'
      ? '搜索成员昵称或账号'
      : '搜索昵称或账号'
  search.autocomplete = 'off'
  const select = document.createElement('select')
  select.name = input.name
  select.required = input.required
  select.setAttribute('aria-label', input.closest('label').textContent.trim())
  select.add(new Option('请选择用户', ''))
  const more = button('下一页')
  const prev = button('上一页')
  const status = document.createElement('span')
  input.replaceWith(box)
  box.append(search, select, prev, status, more)
  let timer,
    sequence = 0,
    page = 1
  const source = input.name === 'otherId' ? form.elements.userId : null
  if (source)
    source.addEventListener('change', () => {
      search.value = ''
      load(1)
    })
  async function load(target) {
    const current = ++sequence
    prev.disabled = more.disabled = true
    status.textContent = '查询中…'
    const params = new URLSearchParams({ appId: form.elements.appId.value, q: search.value, page: target })
    if (input.dataset.scope) {
      select.replaceChildren(new Option('请选择用户', ''))
      params.set('scope', input.dataset.scope)
      if (source && !source.value) {
        status.textContent = '请先选择第一位用户'
        return
      }
      params.set('resource', input.dataset.resource || form.elements.resource.value)
      params.set('parentId', source ? source.value : form.elements.parentId.value)
    }
    try {
      const res = await fetch('/admin/user-options?' + params)
      if (!res.ok || res.redirected) throw Error()
      const users = await res.json()
      if (current !== sequence) return
      const selected = select.value
      const old = select.selectedOptions[0]?.textContent
      select.replaceChildren(new Option('请选择用户', ''))
      if (selected && !users.some((u) => u.id === selected)) select.add(new Option(old, selected))
      for (const user of users) select.add(new Option(user.displayName, user.id))
      select.value = selected
      page = target
      prev.disabled = page === 1
      more.disabled = users.length < 20
      prev.hidden = more.hidden = page === 1 && more.disabled
      status.textContent = users.length ? (prev.hidden ? '' : '第 ' + page + ' 页') : '暂无匹配的用户'
    } catch {
      status.textContent = '用户加载失败，请刷新重试'
    }
  }
  prev.onclick = () => load(page - 1)
  more.onclick = () => load(page + 1)
  search.oninput = () => {
    clearTimeout(timer)
    sequence++
    select.value = ''
    select.dispatchEvent(new Event('change'))
    timer = setTimeout(() => load(1), 220)
  }
  search.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      load(1)
    }
  }
  const dialog = form.closest('dialog')
  if (dialog)
    new MutationObserver(() => {
      if (dialog.open) load(1)
    }).observe(dialog, { attributes: true, attributeFilter: ['open'] })
  if (!dialog || dialog.open) load(1)
}

for (const input of document.querySelectorAll('input[type=file]')) {
  const gallery = document.createElement('div')
  gallery.className = 'upload-gallery'
  input.closest('label').after(gallery)
  let urls = []
  function render() {
    for (const url of urls) URL.revokeObjectURL(url)
    urls = []
    gallery.replaceChildren()
    const files = [...input.files]
    let error = ''
    if (files.length > 6 || files.reduce((sum, f) => sum + f.size, 0) > 30 * 1024 * 1024)
      error = '最多 6 个文件，总计不超过 30 MiB'
    if (files.some((f) => f.size > 8 * 1024 * 1024 || !f.size)) error = '请选择非空且不超过 8 MiB 的文件'
    input.setCustomValidity(error)
    if (error) {
      input.reportValidity()
      return
    }
    for (const file of files) {
      const tile = document.createElement('div')
      let tag = 'img'
      if (file.type.startsWith('video/')) tag = 'video'
      if (file.type.startsWith('audio/') || /\.(m4a|wav)$/i.test(file.name)) tag = 'audio'
      const media = document.createElement(tag)
      const url = URL.createObjectURL(file)
      urls.push(url)
      media.src = url
      if (media.tagName !== 'IMG') media.controls = true
      else media.alt = file.name
      const remove = button('移除')
      remove.onclick = () => {
        const next = new DataTransfer()
        for (const entry of files) if (entry !== file) next.items.add(entry)
        input.files = next.files
        render()
      }
      tile.append(media, remove)
      gallery.append(tile)
    }
  }
  input.onchange = render
  input.form.addEventListener('reset', () => setTimeout(render))
}
for (const search of document.querySelectorAll('.place-options input[type=search]')) {
  search.oninput = () => {
    for (const label of search.nextElementSibling.children)
      label.hidden = !label.textContent.toLowerCase().includes(search.value.trim().toLowerCase())
  }
  search.onkeydown = (e) => {
    if (e.key === 'Enter') e.preventDefault()
  }
}
for (const clear of document.querySelectorAll('[data-clear]')) {
  clear.onclick = () => {
    for (const field of clear.closest('details').querySelectorAll('input')) {
      if (field.type === 'checkbox') field.checked = false
      else field.value = ''
    }
  }
}
const moreLists = document.querySelector('[data-more]')
if (moreLists)
  moreLists.onclick = () => {
    const next = document.querySelector('.reset-list[hidden]')
    if (next) {
      next.hidden = false
      next.open = true
    }
    moreLists.disabled = !document.querySelector('.reset-list[hidden]')
  }

for (const quota of document.querySelectorAll('[data-quota]')) {
  const mode = quota.closest('form').elements.mode
  const update = () => {
    quota.hidden = mode.value !== 'quota'
  }
  mode.addEventListener('change', update)
  update()
}

const inboxCompose = document.querySelector('#inbox-compose')
if (inboxCompose) {
  const fields = inboxCompose.elements
  fields.userId.onchange = () => {
    const ids = fields.recipients.value.split(/[\s,，;；]+/).filter(Boolean)
    if (fields.userId.value && !ids.includes(fields.userId.value)) ids.push(fields.userId.value)
    fields.recipients.value = ids.join('\n')
    fields.userId.value = ''
  }
  function updateInboxFields() {
    const all = fields.scope.value === 'all'
    fields.recipients.disabled = all
    fields.recipients.required = !all
    fields.confirmAll.disabled = !all
    fields.confirmAll.required = all
    inboxCompose.querySelector('[data-all]').hidden = !all
    inboxCompose.querySelector('[data-selected]').hidden = all
    fields.targetId.disabled = !fields.targetType.value
    fields.targetId.required = !!fields.targetType.value
  }
  fields.scope.onchange = () => {
    fields.confirmAll.checked = false
    updateInboxFields()
  }
  fields.targetType.onchange = updateInboxFields
  updateInboxFields()
}

// 沿用现有表单鉴权，私钥只在提交时送入加密保存接口。
for (const form of document.querySelectorAll('form[data-apns]')) {
  const picker = form.querySelector('[data-key-file]')
  const status = form.querySelector('[data-key-status]')
  const button = form.querySelector('button[name="action"]')
  const key = form.elements.privateKey
  if (!window.isSecureContext) {
    picker.disabled = key.disabled = true
    status.textContent = '请使用 HTTPS 或本机 127.0.0.1 地址上传私钥。'
    continue
  }
  let selected = ''
  form.closest('dialog')?.addEventListener('close', () => {
    selected = ''
    form.reset()
    key.disabled = button.disabled = false
    status.textContent = ''
  })
  picker.addEventListener('change', async () => {
    selected = ''
    key.value = ''
    const file = picker.files[0]
    key.disabled = Boolean(file)
    button.disabled = Boolean(file)
    status.textContent = ''
    if (!file) return
    try {
      if (!/\.p8$/i.test(file.name) || file.size > 4096) throw Error()
      const text = (await file.text()).trim()
      if (picker.files[0] !== file) return
      if (!/^-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----$/.test(text)) throw Error()
      const id = /^AuthKey_([A-Z0-9]{10})\.p8$/i.exec(file.name)?.[1]
      if (id) form.elements.keyId.value = id.toUpperCase()
      selected = text
      status.textContent = '已读取文件，请核对 Key ID 后保存。'
      button.disabled = false
    } catch {
      if (picker.files[0] !== file) return
      status.textContent = '文件无效，请重新选择 Apple 下载的 .p8 文件。'
      picker.value = ''
      key.disabled = false
      button.disabled = false
    }
  })
  form.addEventListener('formdata', event => {
    if (selected) event.formData.set('privateKey', selected)
  })
}

for (const form of document.querySelectorAll('.record-editor form')) {
  const toggle = form.elements.changePlaces
  if (toggle) {
    toggle.onchange = () => {
      form.querySelector('[data-list-items]').disabled = !toggle.checked
    }
    // 多地点合并为一个字段，避免长清单超出上传表单字段数限制。
    form.addEventListener('formdata', event => {
      if (!toggle.checked) return
      const data = event.formData
      data.set('selectedPlaces', data.getAll('placeIds').join(','))
      data.delete('placeIds')
    })
  }
  const visit = form.elements.visitStatus
  if (visit) visit.onchange = () => {
    if (visit.value !== 'Visited') form.elements.rating.value = ''
  }
}
