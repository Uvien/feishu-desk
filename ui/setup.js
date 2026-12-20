;(() => {
  'use strict'

  function setup({modal, rpc, notice, esc, demo, refresh, loadRules}) {
    const $ = id => document.getElementById(id)
    const summary = s =>
      '星标 ' + s.stars + ' · 栏目 ' + s.views + ' · 模板 ' + s.templates +
      ' · 工作区关联 ' + s.bindings + ' · 派发记录 ' + s.records

    /** 展示可核对的命令，登录和安装都由本人在终端完成。 */
    function instructions(key, item) {
      if (item.ok) return ''
      const commands = []
      const missing = item.message.includes('找不到 ')
      if (key === 'project') {
        if (missing) commands.push('npm install -g @lark-project/meegle@1.0.1')
        commands.push('meegle auth login')
      }
      if (key === 'docs') {
        if (missing) commands.push('npm install -g @larksuite/cli@1.0.60')
        if (missing || item.message.includes('config init')) commands.push('lark-cli config init')
        commands.push('lark-cli auth login --scope "docx:document:readonly wiki:node:retrieve"')
      }
      if (!commands.length) return ''
      const tip = key === 'docs' ? '仅首次配置应用时运行 config init。' : '选择你所在团队的飞书项目站点。'
      return '<details class="setup-instructions"' + (key === 'project' ? ' open' : '') +
        '><summary>在终端中连接</summary><p class="hint">按需运行以下命令。' + tip + '</p>' +
        commands.map(cmd => '<code>' + esc(cmd) + '</code>').join('') + '</details>'
    }

    async function diagnose() {
      modal('环境检查', '<p class="hint">正在检查本机工具与登录状态…</p>', '', '', 'diagnostics')
      const anchor = $('msg')
      const result = await rpc('diagnostics')
      if (!anchor.isConnected) return
      const labels = { project:'飞书项目', docs:'飞书云文档 · 可选', orca:'Orca 与 Agent · 可选' }
      const rows = Object.entries(labels).map(([key,name]) => {
        const item = result[key]
        return '<div class="wb-probe"><span class="wb-state" data-state="' +
          (item.ok ? 'done' : 'blocked') + '">' + (item.ok ? '通过' : '检查') +
          '</span><div><h3>' + name + '</h3><p class="hint">' + esc(item.message) +
          '</p>' + instructions(key,item) + '</div></div>'
      }).join('')
      modal('环境检查', rows +
          '<p class="hint">查待办只需飞书项目。读取文档还需要本人有原文权限。切换账号前请处理本机记录。</p>' +
          '<div class="setup-actions"><button class="secondary" id="desk-rules">流程分类</button>' +
          (demo ? '' : '<button class="secondary" id="desk-transfer">迁移本机数据</button>') + '</div>',
        '<button class="secondary" data-wb="diagnostics">重新检查</button>' +
        '<button class="primary" id="setup-finish">' + (result.project.ok ? '刷新待办' : '稍后连接') + '</button>',
        '本机检查不会启动 Agent 或修改飞书', 'diagnostics')
      $('setup-finish').onclick = () => {
        $('drawer').close()
        if (result.project.ok) refresh()
      }
      if (!demo) $('desk-transfer').onclick = transfer
      $('desk-rules').onclick = loadRules
    }

    /** 第二次点击再保存文件，保留桌面端所需的用户手势。 */
    function transfer() {
      modal('迁移本机数据',
        '<p>仅使用本人从旧版导出的文件。导出包含模板、标题、工作区及分支等个人信息，请妥善保管。</p>' +
        '<p class="hint">导入按类别跳过已有数据，工作区关联按工作项判断。导入前请关闭其他需求台面板并保存周报草稿。</p>' +
        '<div class="setup-actions"><button id="prepare-export" class="secondary">预览导出</button>' +
        '<button id="choose-data" class="secondary">选择文件</button></div>' +
        '<input type="file" accept=".json" id="transfer-input" hidden>' +
        '<p class="hint">也可在下方粘贴本人导出的 JSON</p>' +
        '<textarea id="transfer-text" maxlength="360000" aria-label="粘贴配置" rows="4"></textarea>',
        '<button id="preview-data" class="primary">预览导入</button>', '', 'transfer')
      const file = $('transfer-input')
      const input = $('transfer-text')
      $('choose-data').onclick = () => file.click()
      file.onchange = async () => {
        const selected = file.files[0]
        if (!selected) return
        input.value = ''
        if (selected.size > 360000) return notice('文件过大。')
        try { input.value = await selected.text() } catch { notice('请重新选择文件。') }
      }
      $('prepare-export').onclick = () => preview({op:'export'})
      $('preview-data').onclick = () => preview({op:'preview',text:input.value})
    }

    async function preview(request) {
      const anchor = $('msg')
      try {
        const result = await rpc('transfer',request)
        if (!anchor.isConnected) return
        const exporting = request.op === 'export'
        const info = exporting ? '请核对导出内容，不要公开文件。' : '跳过已有记录 ' + result.skipped + ' 项，确认有效期两分钟。'
        modal(exporting ? '确认导出' : '确认导入',
          '<p>' + esc(summary(result.summary)) + '</p><p class="hint">' + esc(info) + '</p>' +
          (exporting ? '<textarea readonly id="transfer-text" rows="5" aria-label="导出内容"></textarea>' : ''),
          '<button class="secondary" id="transfer-back">返回</button>' +
          '<button class="primary" id="transfer-confirm">' + (exporting ? '保存文件' : '确认导入') + '</button>', '', 'transfer')
        $('transfer-back').onclick = transfer
        if (exporting) $('transfer-text').value = result.text
        const confirm = $('transfer-confirm')
        confirm.disabled = !exporting && !result.count
        confirm.onclick = async () => {
          confirm.disabled = true
          try {
            if (exporting) {
              if (!window.orca?.files?.saveAs) return notice('请选中上方文本并复制到本机文件。')
              const saved = await window.orca.files.saveAs({
                suggestedName:'feishu-desk.backup.json', mimeType:'application/json', data:result.text,
              })
              if (confirm.isConnected && saved.status === 'saved') notice('已保存，请妥善保管文件。')
            } else {
              await rpc('transfer',{ op:'apply',token:result.token })
              if (confirm.isConnected) modal('导入完成','<p>请重新打开需求台以载入个人设置。</p>',
                '<button data-do="close" class="primary">完成</button>')
            }
          } catch (err) {
            if (confirm.isConnected) notice(exporting ? '保存失败，可复制上方文本。' : err.message)
          } finally {
            if (exporting) confirm.disabled = false
          }
        }
      } catch (err) {
        if (anchor.isConnected) notice(err.message)
      }
    }
    return {diagnose}
  }
  window.DeskSetup = {setup}
})()
