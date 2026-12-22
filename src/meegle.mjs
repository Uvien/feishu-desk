const PAGE_SIZE = 50
const LOGIN_HINT = '飞书项目未登录或登录已过期，请在终端执行 meegle auth login。'

function text(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

/** 拒绝已丢失精度的数字，长 ID 必须由 CLI 以字符串返回。 */
function itemId(value) {
  const id = text(value)
  if (!/^[1-9]\d*$/.test(id) || (typeof value === 'number' && !Number.isSafeInteger(value))) {
    throw new Error('工作项 ID 缺失或无效。')
  }
  return id
}

function spaceKey(value) {
  if (typeof value !== 'string' || !/^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(value)) {
    throw new Error('飞书项目空间标识缺失或无效。')
  }
  return value
}

/** 直接保留 CLI 的 Markdown。结构化富文本中，链接目标可能与显示文字分开存储。 */
function description(value) {
  if (typeof value === 'string') return value
  const parts = []
  function collect(node, key) {
    if (typeof node === 'string') {
      if (
        /^(text|content|insert|markdown|title|label|url|href|link|target)$/.test(key) ||
        /https?:\/\//i.test(node)
      ) {
        parts.push(node)
      }
    } else if (Array.isArray(node)) {
      for (const element of node) collect(element, key)
    } else if (node && typeof node === 'object') {
      for (const [name, child] of Object.entries(node)) collect(child, name)
    }
  }
  collect(value, 'content')
  return parts.join('\n')
}

function todoItem(row) {
  const info = row?.work_item_info
  return {
    id: itemId(info?.work_item_id),
    projectKey: spaceKey(row.project_key),
    projectName: text(row.project_name),
    title: text(info.work_item_name),
    status: text(info.work_item_status?.name || row.state_info?.start_state_key_name),
    type: text(info.work_item_type_key),
    description: description(info.description),
    url: text(info.work_item_url || row.work_item_url),
    node: text(row.node_info?.node_name),
    priority: text(info.priority?.label ?? info.priority),
    start: text(row.schedule?.start_time),
    due: text(row.schedule?.end_time),
  }
}

/** 只向调用方提供可公开的错误提示，避免 CLI 的参数、响应或凭证进入消息。 */
function cliError(error, operation) {
  const reason = [error?.code, error?.message, error?.err_msg, error?.stderr, text(error)].join(' ')
  if (/ENOENT|command not found/i.test(reason)) return new Error('找不到 meegle，请检查 CLI 安装和 PATH。')
  if (/unauthenticated|unauthorized|not logged|auth login|\b401\b|未登录|登录过期/i.test(reason))
    return new Error(LOGIN_HINT)
  if (/forbidden|permission denied|\b403\b|无权限|权限不足/i.test(reason))
    return new Error('没有访问权限，请检查飞书项目空间授权。')
  return new Error('飞书项目' + operation + '失败，请检查 CLI 登录状态、权限和网络。')
}

export function createMeegle(run) {
  async function call(operation, ...args) {
    let result
    try {
      result = await run('meegle', [...args, '--format', 'json'])
    } catch (error) {
      throw cliError(error, operation)
    }
    const failed = [result?.code, result?.err_code].some((code) => code != null && code !== 0 && code !== '0')
    if (result?.error || result?.success === false || failed) {
      throw cliError(result.error || result, operation)
    }
    const data = result?.data ?? result
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('飞书项目' + operation + '返回格式异常。')
    }
    return data
  }

  async function checkLogin() {
    const auth = await call('登录校验', 'auth', 'status')
    if (auth.authenticated !== true) throw new Error(LOGIN_HINT)
    return auth.host
  }

  return {
    async list({ page = 1 } = {}) {
      if (!Number.isSafeInteger(page) || page < 1) throw new Error('待办页码必须是正整数。')
      await checkLogin()
      const data = await call('待办查询', 'mywork', 'todo', '--action', 'todo', '--page-num', String(page))
      const { total } = data
      // 部分空页会把空集合编码成 null。仍有待办时不能把缺失的列表当成空页。
      const list = data.list === null && (page - 1) * PAGE_SIZE >= total ? [] : data.list
      if (!Number.isSafeInteger(total) || total < 0 || !Array.isArray(list)) {
        throw new Error('飞书项目待办分页格式异常。')
      }
      return { items: list.map(todoItem), total, hasMore: list.length > 0 && page * PAGE_SIZE < total }
    },

    async detail({ projectKey, id } = {}) {
      const key = spaceKey(projectKey)
      const expectedId = itemId(id)
      await checkLogin()
      const data = await call(
        '详情查询',
        'workitem',
        'get',
        '--project-key',
        key,
        '--work-item-id',
        expectedId,
      )
      const attr = data.work_item_attribute
      const project = attr?.owned_project
      if (itemId(attr?.work_item_id) !== expectedId || spaceKey(project?.key) !== key) {
        throw new Error('工作项与请求的 ID 或空间不一致。')
      }
      const fields = data.work_item_fields ?? []
      const nodes = data.work_item_current_node ?? []
      if (!Array.isArray(fields) || !Array.isArray(nodes)) throw new Error('工作项详情字段格式异常。')
      const priority = fields.find((field) => field?.key === 'priority')?.value
      // 从链接打开的工作项可能不在待办列表，仍需保留团队配置使用的类型标识。
      const typeKey = text(attr.work_item_type?.key || attr.work_item_type_key)
      return {
        id: expectedId,
        projectKey: key,
        projectName: text(project.name),
        title: text(attr.work_item_name),
        status: text(attr.work_item_status?.name),
        type: text(attr.work_item_type?.name) || typeKey,
        typeKey,
        description: description(fields.find((field) => field?.key === 'description')?.value),
        url: text(attr.work_item_url || data.work_item_url),
        node: nodes
          .map((node) => text(node?.name))
          .filter(Boolean)
          .join('、'),
        priority: text(priority?.label ?? priority),
        due: nodes.length === 1 ? text(nodes[0]?.estimated_end_time) : '',
      }
    },

    async resolve(url) {
      const link = typeof url === 'string' && URL.parse(url)
      if (!link || link.protocol !== 'https:' || link.username || link.password) {
        throw new Error('请提供有效的 HTTPS 工作项详情链接。')
      }
      // 由官方解码器区分详情、视图和旧版路由，查询参数不能作为工作项标识。
      const decoded = await call('链接解码', 'url', 'decode', '--url', link.href)
      if (decoded.url_kind !== 'workitem_detail') throw new Error('请提供飞书项目工作项详情页链接。')
      const id = itemId(decoded.work_item_id)
      const simple = spaceKey(decoded.simple_name)
      const host = await checkLogin()
      if (host && link.host !== host) throw new Error('工作项链接与当前登录的飞书项目站点不一致。')
      const result = await call('空间查询', 'project', 'search', '--project-key', simple)
      if (!Array.isArray(result.projects)) throw new Error('飞书项目空间查询格式异常。')
      const matches = result.projects.filter((project) => project?.simple_name === simple)
      if (matches.length !== 1 || result.pagination?.has_more) {
        throw new Error('无法唯一确定飞书项目空间，请核对详情链接和访问权限。')
      }
      return { id, projectKey: spaceKey(matches[0].project_key) }
    },
  }
}
