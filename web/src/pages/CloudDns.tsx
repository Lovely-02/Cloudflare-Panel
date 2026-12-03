import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, Plus, RefreshCw, Search } from 'lucide-react'
import { authHeaders } from '../lib/api'
import { Modal, useConfirm } from '../components/UI'

interface CloudRecord {
	id: string
	type: string
	name: string
	content?: string
	data?: Record<string, unknown>
	priority?: number
	ttl: number
	proxied?: boolean
	proxiable?: boolean
	comment?: string
	tags?: string[]
	modified_on?: string
	created_on?: string
}

interface ZoneRecords {
	zone: string
	records: CloudRecord[]
	managed_names: string[]
	usage?: { record_quota?: number; record_usage?: number }
}

interface Props {
	token: string
	onUnauthorized: () => void
}

const recordTypes =
	'A AAAA CAA CERT CNAME DNSKEY DS HTTPS LOC MX NAPTR NS OPENPGPKEY PTR SMIMEA SRV SSHFP SVCB TLSA TXT URI'.split(' ')
const structuredFields: Record<string, string[]> = {
	CAA: ['flags', 'tag', 'value'],
	CERT: ['type', 'key_tag', 'algorithm', 'certificate'],
	DNSKEY: ['flags', 'protocol', 'algorithm', 'public_key'],
	DS: ['key_tag', 'algorithm', 'digest_type', 'digest'],
	HTTPS: ['priority', 'target', 'value'],
	LOC: [
		'lat_degrees',
		'lat_minutes',
		'lat_seconds',
		'lat_direction',
		'long_degrees',
		'long_minutes',
		'long_seconds',
		'long_direction',
		'altitude',
		'size',
		'precision_horz',
		'precision_vert'
	],
	NAPTR: ['order', 'preference', 'flags', 'service', 'regex', 'replacement'],
	SMIMEA: ['usage', 'selector', 'matching_type', 'certificate'],
	SRV: ['priority', 'weight', 'port', 'target'],
	SSHFP: ['algorithm', 'type', 'fingerprint'],
	SVCB: ['priority', 'target', 'value'],
	TLSA: ['usage', 'selector', 'matching_type', 'certificate'],
	URI: ['weight', 'target']
}
const tunnel = (record: CloudRecord) => record.type === 'CNAME' && /\.cfargotunnel\.com\.?$/i.test(record.content ?? '')
const displayType = (record: CloudRecord) => (tunnel(record) ? '隧道' : record.type)
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function CloudDns({ token, onUnauthorized }: Props) {
	const confirm = useConfirm()
	const [zone, setZone] = useState<ZoneRecords | null>(null)
	const [revision, setRevision] = useState(0)
	const [loadedRevision, setLoadedRevision] = useState(-1)
	const [query, setQuery] = useState('')
	const [typeFilter, setTypeFilter] = useState('')
	const [proxyFilter, setProxyFilter] = useState('')
	const [sort, setSort] = useState('name')
	const [details, setDetails] = useState(true)
	const [importProxy, setImportProxy] = useState('')
	const [checked, setChecked] = useState<string[]>([])
	const [editor, setEditor] = useState<CloudRecord | 'new' | null>(null)
	const [busy, setBusy] = useState(false)
	const [loadError, setLoadError] = useState('')
	const [actionError, setActionError] = useState('')
	const [notice, setNotice] = useState('')
	const loading = loadedRevision !== revision
	const canWrite = !!zone && !busy && !loading && !loadError

	useEffect(() => {
		const controller = new AbortController()
		const load = async () => {
			try {
				const response = await fetch('/api/dns', {
					headers: authHeaders(token),
					cache: 'no-store',
					signal: controller.signal
				})
				if (response.status === 401) {
					onUnauthorized()
					return
				}
				const data = await response.json().catch(() => null)
				if (!response.ok) throw new Error(data?.error ?? `请求失败（${response.status}）`)
				if (controller.signal.aborted) return
				setZone(data as ZoneRecords)
				setChecked([])
				setLoadError('')
			} catch (error) {
				if (!controller.signal.aborted) setLoadError(errorText(error))
			} finally {
				if (!controller.signal.aborted) setLoadedRevision(revision)
			}
		}
		void load()
		return () => controller.abort()
	}, [token, revision, onUnauthorized])

	const request = async (path: string, init?: RequestInit, options?: Record<string, string>) => {
		const response = await fetch(`/api/dns${path}?${new URLSearchParams({ zone: zone?.zone ?? '', ...options })}`, {
			...init,
			cache: 'no-store',
			headers: { ...authHeaders(token), ...init?.headers }
		})
		if (response.status === 401) onUnauthorized()
		if (!response.ok) {
			const data = await response.json().catch(() => null)
			throw new Error(data?.error ?? `请求失败（${response.status}）`)
		}
		return response
	}

	const action = async (run: () => Promise<string>, refresh = true) => {
		setBusy(true)
		setActionError('')
		setNotice('')
		try {
			setNotice(await run())
		} catch (error) {
			setActionError(errorText(error))
		} finally {
			if (refresh) setRevision((value) => value + 1)
			setBusy(false)
		}
	}

	const isManaged = (record: CloudRecord) =>
		record.type === 'A' && (zone?.managed_names ?? []).some((name) => name.toLowerCase() === record.name.toLowerCase())
	const jsonRequest = (method: string, body: unknown): RequestInit => ({
		method,
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	})
	const save = (payload: object) => {
		void action(async () => {
			const creating = editor === 'new'
			if (!editor) return ''
			await request(editor === 'new' ? '' : `/records/${editor.id}`, jsonRequest(creating ? 'POST' : 'PATCH', payload))
			setEditor(null)
			return creating ? 'DNS 记录已添加' : 'DNS 记录已更新'
		})
	}

	const remove = async (ids: string[]) => {
		const includesManaged = zone?.records.some((record) => ids.includes(record.id) && isManaged(record))
		const warning = includesManaged ? ' 所选 DDNS 记录可能在下次同步时重新创建。' : ''
		if (!await confirm({ title: '删除 DNS 记录', description: `确定删除这 ${ids.length} 条 Cloudflare DNS 记录？${warning}`, confirmText: '删除记录' })) return
		void action(async () => {
			await request('/batch-delete', jsonRequest('POST', { ids }))
			return `已删除 ${ids.length} 条记录`
		})
	}

	const upload = async (file?: File) => {
		if (!file) return
		if (file.size === 0 || file.size > 256 * 1024) {
			setActionError('请选择 1 字节至 256 KiB 的 BIND 区域文件')
			return
		}
		if (!await confirm({ title: '导入 BIND 区域文件', description: `确定将 ${file.name} 导入当前 Cloudflare Zone？文件中的记录将提交至 Cloudflare。`, confirmText: '开始导入' })) return
		void action(async () => {
			const response = await request(
				'/import',
				{ method: 'POST', body: file },
				importProxy ? { proxied: importProxy } : undefined
			)
			const result = await response.json()
			return `导入完成，新增 ${result.recs_added ?? '—'} 条，文件包含 ${result.total_records_parsed ?? '—'} 条记录`
		})
	}

	const download = () =>
		void action(async () => {
			const response = await request('/export')
			const url = URL.createObjectURL(await response.blob())
			const link = document.createElement('a')
			link.href = url
			link.download = `dns-${zone?.zone}.zone`
			link.click()
			window.setTimeout(() => URL.revokeObjectURL(url), 1000)
			return '区域文件已导出'
		}, false)

	const records = zone?.records ?? []
	const types = [...new Set(records.map(displayType))].sort()
	const search = query.trim().toLowerCase()
	const visible = records
		.filter(
			(record) =>
				(!typeFilter || displayType(record) === typeFilter) &&
				(!proxyFilter || (proxyFilter === 'proxy' ? record.proxied : !record.proxied)) &&
				[record.name, record.content, record.comment, ...(record.tags ?? []), JSON.stringify(record.data ?? '')].some(
					(value) => value?.toLowerCase().includes(search)
				)
		)
		.sort((a, b) =>
			sort === 'ttl'
				? a.ttl - b.ttl
				: sort === 'type'
					? displayType(a).localeCompare(displayType(b))
					: a.name.localeCompare(b.name)
		)
	const selectable = visible.map((record) => record.id)
	const allChecked = selectable.length > 0 && selectable.every((id) => checked.includes(id))

	return (
		<section className='glass-panel records-panel cloud-dns'>
			<div className='records-toolbar'>
				<div className='search-field'>
					<Search size={17} />
					<input
						aria-label='搜索 Cloudflare DNS 记录'
						placeholder='搜索域名、内容、标签或注释'
						value={query}
						onChange={(event) => setQuery(event.target.value)}
					/>
				</div>
				<div className='cloud-actions'>
					<button
						type='button'
						className='button button-secondary'
						disabled={busy || loading}
						onClick={() => setRevision((value) => value + 1)}
					>
						<RefreshCw size={15} />
						刷新
					</button>
					<label className='button button-secondary cloud-upload' aria-disabled={!canWrite}>
						<ArrowUpFromLine size={15} />
						导入
						<input
							type='file'
							aria-label='导入区域文件'
							disabled={!canWrite}
							onChange={(event) => {
								upload(event.target.files?.[0])
								event.target.value = ''
							}}
						/>
					</label>
					<button type='button' className='button button-secondary' disabled={!canWrite} onClick={download}>
						<ArrowDownToLine size={15} />
						导出
					</button>
					<button
						type='button'
						className='button button-primary'
						disabled={!canWrite}
						onClick={() => {
							setActionError('')
							setEditor('new')
						}}
					>
						<Plus size={16} />
						添加记录
					</button>
				</div>
			</div>
			<div className='cloud-options'>
				<label>
					类型{' '}
					<select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
						<option value=''>全部</option>
						{types.map((type) => (
							<option key={type}>{type}</option>
						))}
					</select>
				</label>
				<label>
					代理{' '}
					<select value={proxyFilter} onChange={(event) => setProxyFilter(event.target.value)}>
						<option value=''>全部</option>
						<option value='proxy'>已代理</option>
						<option value='dns'>仅 DNS</option>
					</select>
				</label>
				<label>
					导入代理{' '}
					<select value={importProxy} onChange={(event) => setImportProxy(event.target.value)}>
						<option value=''>Cloudflare 默认</option>
						<option value='true'>启用代理</option>
						<option value='false'>仅 DNS</option>
					</select>
				</label>
				<label>
					排序{' '}
					<select value={sort} onChange={(event) => setSort(event.target.value)}>
						<option value='name'>名称</option>
						<option value='type'>类型</option>
						<option value='ttl'>TTL</option>
					</select>
				</label>
				<label>
					<input type='checkbox' checked={details} onChange={(event) => setDetails(event.target.checked)} />{' '}
					显示标签、注释与详情
				</label>
				{checked.length > 0 && (
					<button
						className='button button-danger'
						disabled={!canWrite || checked.length > 100}
						onClick={() => remove(checked)}
					>
						删除所选 ({checked.length})
					</button>
				)}
				{checked.length > 100 && <span>每次最多删除 100 条</span>}
			</div>
			{loadError && (
				<p className='cloud-feedback' role='alert'>
					{loadError}
				</p>
			)}
			{actionError && !editor && (
				<p className='cloud-feedback' role='alert'>
					{actionError}
				</p>
			)}
			{(busy || loading || notice) && (
				<p className='cloud-feedback' role='status'>
					{busy ? '正在提交请求…' : loading ? '正在读取 Cloudflare 记录…' : notice}
				</p>
			)}
			{zone && (
				<>
					<div className='cloud-table-scroll' role='region' aria-label='DNS 记录列表' tabIndex={0}>
						<table className='cloud-table'>
							<thead>
								<tr>
									<th className='cloud-select'>
										<input
											type='checkbox'
											aria-label='选择筛选结果中的可删除记录'
											checked={allChecked}
											disabled={!canWrite || !selectable.length}
											onChange={() =>
												setChecked(
													allChecked
														? checked.filter((id) => !selectable.includes(id))
														: [...new Set([...checked, ...selectable])]
												)
											}
										/>
									</th>
									<th className='cloud-name'>名称</th>
									<th className='cloud-type'>类型</th>
									<th className='cloud-content'>内容</th>
									<th className='cloud-proxy'>代理</th>
									<th className='cloud-ttl'>TTL</th>
									{details && (
										<>
											<th className='cloud-tags'>标签</th>
											<th className='cloud-comment'>注释</th>
											<th className='cloud-record-details'>详情</th>
										</>
									)}
									<th className='cloud-actions-cell'>操作</th>
								</tr>
							</thead>
							<tbody>
								{visible.map((record) => (
									<tr key={record.id}>
										<td className='cloud-select'>
											<input
												type='checkbox'
												aria-label={`选择 ${record.name}`}
												checked={checked.includes(record.id)}
												disabled={!canWrite}
												onChange={(event) =>
													setChecked(
														event.target.checked ? [...checked, record.id] : checked.filter((id) => id !== record.id)
													)
												}
											/>
										</td>
										<td className='cloud-name'>
											<strong>{record.name}</strong>
											{isManaged(record) && <small className='cloud-managed'>DDNS 同步</small>}
										</td>
										<td className='cloud-type'>{displayType(record)}</td>
										<td className='cloud-content'>
											{record.priority == null ? '' : `${record.priority} `}
											{record.content ?? (record.data ? JSON.stringify(record.data) : '—')}
										</td>
										<td className='cloud-proxy'>{record.proxied ? '已代理' : '仅 DNS'}</td>
										<td className='cloud-ttl'>{record.ttl === 1 ? '自动' : `${record.ttl} 秒`}</td>
										{details && (
											<>
												<td className='cloud-tags' data-empty={!record.tags?.length}>{record.tags?.join(', ') || '—'}</td>
												<td className='cloud-comment' data-empty={!record.comment}>{record.comment || '—'}</td>
												<td className='cloud-record-details'>
													<details>
														<summary>查看</summary>
														<dl>
															<dt>记录 ID</dt>
															<dd>{record.id}</dd>
															<dt>创建时间</dt>
															<dd>{record.created_on ? new Date(record.created_on).toLocaleString() : '—'}</dd>
															<dt>更新时间</dt>
															<dd>{record.modified_on ? new Date(record.modified_on).toLocaleString() : '—'}</dd>
														</dl>
													</details>
												</td>
											</>
										)}
										<td className='cloud-actions-cell'>
											<button
												className='button button-secondary'
												disabled={!canWrite}
												onClick={() => {
													setActionError('')
													setEditor(record)
												}}
											>
												编辑
											</button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					{!visible.length && <p className='cloud-feedback'>没有匹配的 DNS 记录</p>}
					<footer className='records-panel-footer'>
						<span>
							显示 {visible.length} / {records.length} 条 Cloudflare DNS 记录
						</span>
						{zone.usage?.record_quota != null && (
							<span>
								已使用 {zone.usage.record_usage ?? records.length} / {zone.usage.record_quota} 条
							</span>
						)}
					</footer>
				</>
			)}
			{editor && (
				<DnsEditor
					record={editor === 'new' ? null : editor}
					managed={editor !== 'new' && isManaged(editor)}
					busy={busy}
					error={actionError}
					onSave={save}
					onClose={() => {
						setActionError('')
						setEditor(null)
					}}
				/>
			)}
		</section>
	)
}

function DnsEditor({
	record,
	managed,
	busy,
	error,
	onSave,
	onClose
}: {
	record: CloudRecord | null
	managed: boolean
	busy: boolean
	error: string
	onSave: (payload: object) => void
	onClose: () => void
}) {
	const [type, setType] = useState(record?.type ?? 'A')
	const [proxied, setProxied] = useState(!!record?.proxied)
	const [ttl, setTtl] = useState(record?.ttl ?? 1)
	const [validation, setValidation] = useState('')
	const canProxy =
		type === record?.type && record.proxiable != null ? record.proxiable : ['A', 'AAAA', 'CNAME'].includes(type)
	const fields = structuredFields[type]
	const data = type === record?.type ? record?.data : undefined
	const useStructuredData = !!data || (!!fields && (type !== record?.type || !record.content))
	const hasPriority = type === 'MX' || type === 'URI'
	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault()
		setValidation('')
		const form = new FormData(event.currentTarget)
		const value = (name: string) => String(form.get(name) ?? '')
		const payload: Record<string, unknown> = {
			type,
			name: value('name').trim(),
			ttl: canProxy && proxied ? 1 : ttl,
			comment: value('comment'),
			tags: value('tags')
				.split(/\r?\n/)
				.map((tag) => tag.trim())
				.filter(Boolean)
		}
		if (payload.ttl !== 1 && ttl < 30) {
			setValidation('TTL 请输入 1（自动）或 30 至 86400 秒，具体下限取决于 Cloudflare 套餐。')
			return
		}
		if (canProxy) payload.proxied = proxied
		if (useStructuredData) {
			try {
				const parsed = JSON.parse(value('data'))
				if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error()
				payload.data = parsed
			} catch {
				setValidation('记录数据必须是有效的 JSON 对象。')
				return
			}
		} else {
			payload.content = value('content')
		}
		if (hasPriority) payload.priority = Number(value('priority'))
		if (record && type === record.type) {
			const original: Record<string, unknown> = {
				...record,
				proxied: !!record.proxied,
				comment: record.comment ?? '',
				tags: record.tags ?? []
			}
			for (const [key, value] of Object.entries(payload)) {
				if (JSON.stringify(value) === JSON.stringify(original[key])) delete payload[key]
			}
			if (!Object.keys(payload).length) {
				onClose()
				return
			}
		}
		onSave(payload)
	}

	return (
		<Modal
			open
			title={record ? '编辑 DNS 记录' : '添加 DNS 记录'}
			description='修改仅作用于当前 Cloudflare Zone，保存后立即提交。'
			onClose={() => { if (!busy) onClose() }}
			footer={<>
				<button type='button' className='button button-secondary' disabled={busy} onClick={onClose}>取消</button>
				<button type='submit' form='dns-record-editor' className='button button-primary' disabled={busy}>{busy ? '正在保存…' : '保存记录'}</button>
			</>}
		>
			<form id='dns-record-editor' className='dns-editor-fields' onSubmit={submit}>
				{managed && (
					<p>DDNS 会在下次同步时更新此域名的 IPv4 地址。改名或改类型后，服务可能会重新创建原来的 A 记录。</p>
				)}
				{record && tunnel(record) && <p>隧道记录使用 CNAME 目标。隧道连接和源站配置由 Cloudflare Tunnel 管理。</p>}
				<label>
					记录类型
					<select
						value={type}
						onChange={(event) => {
							setType(event.target.value)
							setProxied(false)
						}}
					>
						{[...new Set([...recordTypes, ...(record ? [record.type] : [])])].map((item) => (
							<option key={item}>{item}</option>
						))}
					</select>
				</label>
				<label>
					名称
					<input name='name' autoFocus required defaultValue={record?.name} placeholder='@ 或子域名' />
				</label>
				{useStructuredData ? (
					<label>
						记录数据 (JSON)
						<textarea
							name='data'
							key={type}
							rows={6}
							required
							defaultValue={data ? JSON.stringify(data, null, 2) : ''}
						/>
						{fields && <small>字段：{fields.join(', ')}</small>}
					</label>
				) : (
					<label>
						内容
						<textarea
							name='content'
							rows={2}
							key={type}
							required
							defaultValue={type === record?.type ? record.content : ''}
						/>
					</label>
				)}
				{hasPriority && (
					<label>
						优先级
						<input name='priority' type='number' min={0} max={65535} required defaultValue={record?.priority ?? 10} />
					</label>
				)}
				{canProxy && (
					<label className='cloud-proxy'>
						<input type='checkbox' checked={proxied} onChange={(event) => setProxied(event.target.checked)} />
						启用 Cloudflare 代理
					</label>
				)}
				<label>
					TTL（秒，1 为自动）
					<input
						type='number'
						min={1}
						max={86400}
						required
						disabled={canProxy && proxied}
						value={canProxy && proxied ? 1 : ttl}
						onChange={(event) => setTtl(Number(event.target.value))}
					/>
				</label>
				<label>
					注释
					<input name='comment' defaultValue={record?.comment} />
				</label>
				<label>
					标签（每行一个）
					<textarea name='tags' rows={2} defaultValue={record?.tags?.join('\n')} placeholder='owner:team' />
				</label>
				{(validation || error) && <p role='alert'>{validation || error}</p>}
			</form>
		</Modal>
	)
}
