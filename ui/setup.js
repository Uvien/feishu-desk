;(() => {
  'use strict'

  function setup({modal, rpc, notice, esc, demo, refresh, loadRules}) {
    const $ = id => document.getElementById(id)
    const summary = s =>
      '星标 ' + s.stars + ' · 栏目 ' + s.views + ' · 模板 ' + s.templates +
      ' · 工作区关联 ' + s.bindings + ' · 派发记录 ' + s.records

    /** 诊断文案只用于选择步骤，复制内容始终来自固定命令。 */
    function instructions(key, item) {
      const message = typeof item?.message === 'string' ? item.message.trim() : ''
      const ready = item?.ok === true
      const report = '<p class="hint">' + esc(message || (ready ? '检查通过。' : '暂无检查结果，请重新检查。')) + '</p>'
      if (ready || !message || key === 'orca' || /找不到 Node\.js|无法执行|检查超时/.test(message)) return report

      const commands = []
      const missing = message.includes(key === 'project' ? '找不到 meegle' : '找不到 lark-cli')
      let tip = missing ? '首次安装需 Node.js 和 npm。' : ''
      if (key === 'project') {
        if (missing) commands.push(['安装 Meegle', 'npm install -g @lark-project/meegle@1.0.1'])
        if (/auth status/.test(message)) {
          tip = '在终端检查 Meegle CLI，必要时重新登录团队站点。'
          commands.push(['检查登录状态', 'meegle auth status --format json'])
        } else if (missing || /未登录|过期|auth login/.test(message)) {
          tip += missing ? '在终端依次运行，登录时选择团队站点。' : '在终端登录，选择所在团队的项目站点。'
        } else return report
        commands.push(['登录飞书项目', 'meegle auth login'])
      } else {
        tip += '在终端按需运行。'
        if (missing) commands.push(['安装飞书 CLI', 'npm install -g @larksuite/cli@1.0.60'])
        if (message.includes('auth status')) commands.push(['检查登录状态', 'lark-cli auth status --json'])
        if (missing || message.includes('config init')) {
          tip += '仅在未配置应用时运行初始化命令。'
          commands.push(['初始化应用', 'lark-cli config init'])
        }
        if (!commands.length && !message.includes('auth login')) return report
        commands.push(['授权只读访问', 'lark-cli auth login --scope "docx:document:readonly wiki:node:retrieve"'])
      }
      return report + '<p class="setup-tip">' + tip + '</p>' +
        commands.map(([label, cmd]) =>
          '<div class="setup-command"><span>' + label + '</span><code>' + esc(cmd) + '</code>' +
          '<button class="smallbtn" aria-label="复制「' + label + '」命令">复制</button>' +
          '<p class="hint caution" role="status"></p></div>'
        ).join('')
    }

    /** 宿主禁止写入剪贴板时，选中这一条命令，保留键盘复制路径。 */
    async function copyCommand(event) {
      const button = event.target.closest('.setup-command button')
      if (!button || button.ariaBusy === 'true') return
      const row = button.closest('.setup-command')
      const code = row.querySelector('code')
      const feedback = row.querySelector('[role="status"]')
      feedback.textContent = ''
      button.textContent = '复制'
      button.ariaBusy = 'true'
      try {
        await navigator.clipboard.writeText(code.textContent)
        button.textContent = '已复制'
        setTimeout(() => { button.textContent = '复制' }, 1800)
      } catch {
        if (!button.isConnected || !code.getClientRects().length || !$('drawer').open) return
        window.getSelection().selectAllChildren(code)
        feedback.textContent = '已选中命令，请按 ⌘C 或 Ctrl+C 复制。'
        feedback.scrollIntoView({block:'nearest'})
      } finally {
        button.ariaBusy = 'false'
      }
    }

    /** 只有项目身份影响待办，文档和派发的诊断按需展开。 */
    function probe(key, name, item) {
      const ready = item?.ok === true
      const required = key === 'project'
      const state = ready ? 'done' : required ? 'blocked' : 'optional'
      const badge = '<span class="wb-state" data-state="' + state + '">' +
        (ready ? '已就绪' : required ? '待连接' : '未就绪') + '</span>'
      const body = instructions(key, item)
      if (required) return '<section class="wb-probe"><h3>' + name + badge + '</h3>' + body +
        '<p class="setup-next">' + (ready ? '可以刷新待办了。' : '完成后点「重新检查」。') + '</p></section>'
      const hint = key === 'docs' ? '预览文档需使用本人账号授权，并拥有原文访问权。' :
        '派发任务需启用本机 Agent，并准备好本地工作区。'
      return '<details class="wb-probe"><summary>' + badge + name + ' · 可选</summary>' +
        '<p class="hint">' + hint + '</p>' + body + '</details>'
    }

    async function diagnose() {
      modal('环境检查',
        '<div id="setup-results" aria-live="polite"><p class="hint" role="status">正在检查本机工具与登录状态…</p></div>' +
        '<div class="setup-actions"><button class="secondary" id="desk-rules">流程分类</button>' +
        (demo ? '' : '<button class="secondary" id="desk-transfer">迁移本机数据</button>') + '</div>' +
        '<p class="hint">检查只读取工具和登录状态。查看待办无需配置文档或 Agent。</p>',
        '<button class="secondary" id="setup-finish">稍后连接</button>' +
        '<button class="primary" data-wb="diagnostics" id="setup-retry" disabled>检查中…</button>',
        '查看待办只需连接飞书项目', 'diagnostics')
      if (!demo) $('desk-transfer').onclick = transfer
      $('desk-rules').onclick = loadRules
      const results = $('setup-results')
      const retry = $('setup-retry')
      const finish = $('setup-finish')
      finish.onclick = () => $('drawer').close()
      let result
      try {
        result = await rpc('diagnostics')
      } catch (err) {
        results.innerHTML = '<p class="err">' + esc(err?.message || '检查失败，请稍后重试。') + '</p>'
        return
      } finally {
        retry.disabled = false
        retry.textContent = '重新检查'
      }
      // 检查期间可关闭弹窗或进入设置，迟到的结果只属于原面板。
      if (!results.isConnected) return
      if (typeof result?.project?.ok !== 'boolean') {
        results.innerHTML = '<p class="err">未收到飞书项目的检查结果，请重新检查。</p>'
        return
      }
      results.innerHTML = probe('project', '飞书项目', result.project) +
        probe('docs', '飞书云文档', result.docs) + probe('orca', 'Orca 与 Agent', result.orca)
      results.onclick = copyCommand
      if (!result.project.ok) return
      retry.className = 'secondary'
      finish.className = 'primary'
      retry.after(finish)
      finish.textContent = '刷新待办'
      finish.onclick = () => {
        $('drawer').close()
        refresh()
      }
    }

    /** 第二次点击再保存文件，保留桌面端所需的用户手势。 */
    function transfer() {
      modal('迁移本机数据',
        '<p>仅使用本人从需求台导出的文件。导出包含模板、标题、工作区及分支等个人信息，请妥善保管。</p>' +
        '<p class="hint">导入按类别跳过已有数据，二版备份只补缺失的工作区，旧格式按工作项跳过。导入前请关闭其他需求台面板并保存周报草稿。</p>' +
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
