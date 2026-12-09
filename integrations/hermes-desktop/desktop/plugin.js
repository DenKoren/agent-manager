/**
 * Host folders — the Desktop half of hermes-host-dirs.
 *
 * One page, one right-hand pane and a transcript card. Everything that touches
 * the disk or Docker goes through the Python backend (`ctx.rest`); the renderer
 * only picks folders and asks for decisions.
 */

import {
  Badge,
  Button,
  Switch,
  ROUTES_AREA,
  SIDEBAR_NAV_AREA,
  TRANSCRIPT_DIRECTIVE_AREA,
  host,
  useQuery,
  useQueryClient
} from '@hermes/plugin-sdk'
import { useEffect, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

let API = null
const rest = (path, options) => API(path, options)
const invalidate = qc => qc.invalidateQueries({ queryKey: ['hostdirs'] })
const errorText = result =>
  result && result.ok === false ? `${result.error || 'ERROR'}: ${result.message || ''}` : ''

const stateTone = state =>
  ({ live: 'success', stale: 'warn', no_zone: 'warn', stopped: 'muted', no_container: 'muted' })[state] || 'muted'

function Dot({ tone }) {
  const className =
    tone === 'success'
      ? 'bg-(--ui-accent)'
      : tone === 'warn'
        ? 'bg-amber-500'
        : 'bg-(--ui-text-quaternary)'
  return jsx('span', { className: `inline-block size-2 shrink-0 rounded-full ${className}` })
}

function StatusBanner({ summary }) {
  if (!summary) return null
  return jsxs('div', {
    className: 'flex flex-col gap-1 rounded-md border border-(--ui-stroke-secondary) p-2.5',
    children: [
      jsxs('div', {
        className: 'flex items-center gap-2',
        children: [
          jsx(Dot, { tone: stateTone(summary.state) }),
          jsx('span', { className: 'text-xs font-medium', children: summary.message }),
          jsx(Badge, {
            variant: stateTone(summary.state) === 'success' ? 'success' : 'outline',
            size: 'xs',
            children: summary.state
          })
        ]
      }),
      jsxs('div', {
        className: 'flex flex-wrap gap-x-3 gap-y-1 text-[0.68rem] text-(--ui-text-quaternary)',
        children: [
          jsx('span', { children: `mount root: ${summary.mountTarget || '?'}` }),
          jsx('span', {
            children: `${(summary.containers || []).filter(c => c.running).length}/${(summary.containers || []).length} containers running`
          }),
          summary.zone ? jsx('span', { children: `zone: ${summary.zone}` }) : null
        ]
      })
    ]
  })
}

function ModeSwitch({ mode, onChange, disabled }) {
  return jsxs('div', {
    className: 'inline-flex overflow-hidden rounded-[3px] border border-(--ui-stroke-secondary)',
    children: [
      jsx(Button, {
        type: 'button',
        size: 'xs',
        variant: mode === 'ro' ? 'secondary' : 'ghost',
        disabled,
        onClick: () => onChange('ro'),
        children: 'read-only'
      }),
      jsx(Button, {
        type: 'button',
        size: 'xs',
        variant: mode === 'rw' ? 'secondary' : 'ghost',
        disabled,
        onClick: () => onChange('rw'),
        children: 'writable'
      })
    ]
  })
}

function Field({ label, children }) {
  return jsxs('label', {
    className: 'flex flex-col gap-1 text-[0.68rem] text-(--ui-text-tertiary)',
    children: [jsx('span', { children: label }), children]
  })
}

const inputClass =
  'w-full rounded-[3px] border border-(--ui-stroke-secondary) bg-transparent px-2 py-1 text-xs text-(--ui-text-primary) outline-none focus:border-(--ui-accent)'

function AddFolder({ agent, onAdded }) {
  const qc = useQueryClient()
  const [mode, setMode] = useState('ro')
  const [path, setPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const add = async chosen => {
    const target = (chosen || path).trim()
    if (!target || !agent) return
    setBusy(true)
    setError('')
    try {
      const result = await rest('/mounts', {
        method: 'POST',
        body: { agent, host_path: target, mode }
      })
      if (!result.ok) {
        setError(errorText(result))
        return
      }
      setPath('')
      if (result.warning) host.notify({ kind: 'warning', message: result.warning })
      await invalidate(qc)
      onAdded && onAdded(result)
    } catch (e) {
      setError(String(e && e.message ? e.message : e))
    } finally {
      setBusy(false)
    }
  }

  return jsxs('div', {
    className: 'flex flex-col gap-2 rounded-md border border-(--ui-stroke-secondary) p-2.5',
    children: [
      jsxs('div', {
        className: 'flex items-center justify-between gap-2',
        children: [
          jsx('span', { className: 'text-xs font-medium', children: 'Add a host folder' }),
          jsx(ModeSwitch, { mode, onChange: setMode, disabled: busy })
        ]
      }),
      jsxs('div', {
        className: 'flex gap-2',
        children: [
          jsx('input', {
            className: inputClass,
            placeholder: '/Users/you/src/project',
            value: path,
            spellCheck: false,
            onChange: event => setPath(event.target.value),
            onKeyDown: event => {
              if (event.key === 'Enter') add()
            }
          }),
          jsx(Button, {
            type: 'button',
            size: 'sm',
            disabled: busy,
            onClick: async () => {
              setError('')
              let folder = null
              try {
                folder = await PICKER()
              } catch (e) {
                setError(String(e && e.message ? e.message : e))
              }
              if (folder && folder.path) await add(folder.path)
            },
            children: 'Choose…'
          }),
          jsx(Button, {
            type: 'button',
            size: 'sm',
            variant: 'secondary',
            disabled: busy || !path.trim(),
            onClick: () => add(),
            children: busy ? 'Adding…' : 'Add'
          })
        ]
      }),
      error ? jsx('div', { className: 'text-[0.68rem] text-(--dt-destructive)', children: error }) : null
    ]
  })
}

let PICKER = async () => null

function MountRow({ agent, mount, target, onChanged }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const containerPath = target ? `${target}/${mount.name}` : ''

  const setWritable = async writable => {
    setBusy(true)
    try {
      const result = await rest('/mounts', {
        method: 'PATCH',
        body: { agent, name: mount.name, read_only: !writable }
      })
      if (!result.ok) host.notify({ kind: 'error', message: errorText(result) })
      else if (result.warning) host.notify({ kind: 'warning', message: result.warning })
      await invalidate(qc)
      onChanged && onChanged()
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!window.confirm(`Detach ${mount.name} from ${agent}?`)) return
    setBusy(true)
    try {
      const result = await rest(
        `/mounts?agent=${encodeURIComponent(agent)}&name=${encodeURIComponent(mount.name)}`,
        { method: 'DELETE' }
      )
      if (!result.ok) host.notify({ kind: 'error', message: errorText(result) })
      await invalidate(qc)
      onChanged && onChanged()
    } finally {
      setBusy(false)
    }
  }

  return jsxs('div', {
    className: 'flex flex-col gap-1.5 rounded-md border border-(--ui-stroke-secondary) p-2.5',
    children: [
      jsxs('div', {
        className: 'flex items-start justify-between gap-2',
        children: [
          jsxs('div', {
            className: 'min-w-0',
            children: [
              jsxs('div', {
                className: 'flex items-center gap-1.5',
                children: [
                  jsx('span', { className: 'truncate text-xs font-medium', children: mount.name }),
                  jsx(Badge, {
                    variant: mount.active ? 'success' : 'warn',
                    size: 'xs',
                    children: mount.active ? 'attached' : 'saved'
                  })
                ]
              }),
              jsx('div', {
                className: 'truncate text-[0.68rem] text-(--ui-text-tertiary)',
                title: mount.hostPath,
                children: mount.hostPath
              }),
              containerPath
                ? jsx('div', {
                    className: 'truncate text-[0.68rem] text-(--ui-text-quaternary)',
                    children: containerPath
                  })
                : null
            ]
          }),
          jsx(Button, {
            type: 'button',
            size: 'xs',
            variant: 'ghost',
            disabled: busy,
            onClick: remove,
            children: 'Remove'
          })
        ]
      }),
      jsxs('div', {
        className: 'flex items-center gap-2',
        children: [
          jsx(Switch, {
            size: 'xs',
            checked: !mount.readOnly,
            disabled: busy,
            'aria-label': 'writable',
            onCheckedChange: setWritable
          }),
          jsx('span', { className: 'text-[0.68rem] text-(--ui-text-tertiary)', children: 'writable' }),
          busy ? jsx('span', { className: 'text-[0.68rem] text-(--ui-text-quaternary)', children: 'applying…' }) : null
        ]
      })
    ]
  })
}

const requestTone = status =>
  ({ approved: 'success', denied: 'muted', failed: 'destructive', expired: 'muted' })[status] || 'warn'

/** "just now", "3 min ago", "2 h ago", else the date: when the request last changed. */
function when(request) {
  const at = Number(request.updated_at || request.created_at || 0) * 1000
  if (!at) return ''
  const secs = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (secs < 45) return 'just now'
  if (secs < 3600) return `${Math.round(secs / 60)} min ago`
  if (secs < 86400) return `${Math.round(secs / 3600)} h ago`
  return new Date(at).toLocaleDateString()
}

/** One request: a decided one reads as a log line, a pending one carries the actions. */
function RequestRow({ request, onDecided }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const pending = request.status === 'pending'

  const decide = async (action, mode, path) => {
    setBusy(true)
    try {
      const result = await rest(`/requests/${encodeURIComponent(request.id)}/decision`, {
        method: 'POST',
        body: { action, mode, path }
      })
      if (!result.ok) host.notify({ kind: 'error', message: errorText(result) })
      await invalidate(qc)
      onDecided && onDecided()
    } finally {
      setBusy(false)
    }
  }

  const choose = async () => {
    const picked = await PICKER()
    if (picked && picked.path) await decide('approve', request.mode, picked.path)
  }

  const outcome =
    request.status === 'approved'
      ? `approved → ${request.container_path || 'the mount root'}`
      : request.status === 'denied'
        ? 'denied'
        : request.error || ''

  return jsxs('div', {
    className: 'flex flex-col gap-1.5 rounded-md border border-(--ui-stroke-secondary) p-2.5',
    children: [
      jsxs('div', {
        className: 'flex items-start justify-between gap-2',
        children: [
          jsxs('div', {
            className: 'min-w-0',
            children: [
              jsx('div', {
                className: 'truncate text-xs font-medium',
                title: request.host_path,
                children: request.host_path
              }),
              jsx('div', {
                className: 'truncate text-[0.68rem] text-(--ui-text-tertiary)',
                children: [request.mode === 'rw' ? 'read-write' : 'read-only', when(request), request.reason]
                  .filter(Boolean)
                  .join(' · ')
              }),
              outcome
                ? jsx('div', {
                    className: 'truncate text-[0.68rem] text-(--ui-text-quaternary)',
                    title: outcome,
                    children: outcome
                  })
                : null
            ]
          }),
          jsx(Badge, { variant: requestTone(request.status), size: 'xs', children: request.status })
        ]
      }),
      pending
        ? jsxs('div', {
            className: 'flex flex-wrap gap-1.5',
            children: [
              jsx(Button, {
                size: 'xs',
                variant: 'secondary',
                disabled: busy,
                onClick: () => decide('approve', 'ro'),
                children: 'Allow read-only'
              }),
              jsx(Button, {
                size: 'xs',
                variant: 'secondary',
                disabled: busy,
                onClick: () => decide('approve', 'rw'),
                children: 'Allow read-write'
              }),
              jsx(Button, {
                size: 'xs',
                variant: 'ghost',
                disabled: busy,
                onClick: () => decide('deny'),
                children: 'Deny'
              }),
              jsx(Button, {
                size: 'xs',
                variant: 'ghost',
                disabled: busy,
                onClick: choose,
                children: 'Choose another folder…'
              })
            ]
          })
        : null
    ]
  })
}

function Diagnostics() {
  const query = useQuery({
    queryKey: ['hostdirs', 'debug'],
    queryFn: () => rest('/debug'),
    refetchInterval: 15000
  })
  return jsxs('details', {
    className: 'rounded-md border border-(--ui-stroke-secondary) p-2.5 text-[0.68rem]',
    children: [
      jsx('summary', { className: 'cursor-pointer text-(--ui-text-secondary)', children: 'Diagnostics' }),
      jsx('pre', {
        className: 'mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all text-(--ui-text-quaternary)',
        children: JSON.stringify(query.data || query.error || {}, null, 2)
      })
    ]
  })
}

function HostDirsPage({ compact }) {
  const [agent, setAgent] = useState('')
  const [showAll, setShowAll] = useState(false)
  const query = useQuery({
    queryKey: ['hostdirs', 'state', agent],
    queryFn: () => rest(`/state${agent ? `?agent=${encodeURIComponent(agent)}` : ''}`),
    refetchInterval: 3000
  })
  const requestsQuery = useQuery({
    queryKey: ['hostdirs', 'requests'],
    queryFn: () => rest('/requests?limit=50'),
    refetchInterval: 5000
  })
  const data = query.data
  const qc = useQueryClient()
  const refresh = () => invalidate(qc)

  if (query.isError) {
    return jsxs('div', {
      className: 'flex h-full flex-col gap-2 p-3 text-xs',
      children: [
        jsx('div', { className: 'font-medium', children: 'Host folders backend is not answering' }),
        jsx('div', { className: 'text-(--ui-text-tertiary)', children: String(query.error) }),
        jsx(Button, { size: 'xs', variant: 'secondary', onClick: () => query.refetch(), children: 'Retry' })
      ]
    })
  }
  if (!data) {
    return jsx('div', { className: 'p-3 text-xs text-(--ui-text-tertiary)', children: 'Loading…' })
  }
  if (data.ok === false) {
    return jsxs('div', {
      className: 'flex h-full flex-col gap-2 p-3 text-xs',
      children: [
        jsx('div', { className: 'font-medium', children: 'agent-manager is not available' }),
        jsx('div', { className: 'text-(--ui-text-tertiary)', children: errorText(data) }),
        jsx(Diagnostics, {})
      ]
    })
  }

  const agents = data.agents || []
  const current = data.agent || ''
  const summary = data.summary
  const mounts = data.mounts || []
  const target = (summary && summary.mountTarget) || ''
  const allRequests = (requestsQuery.data && requestsQuery.data.requests) || []
  const requests = current ? allRequests.filter(r => !r.agent || r.agent === current) : allRequests
  const active = requests.filter(r => r.status === 'pending')
  const decided = requests.filter(r => r.status !== 'pending')
  const shownDecided = decided.slice(0, showAll ? decided.length : compact ? 3 : 5)
  const hidden = decided.length - shownDecided.length

  return jsxs('div', {
    className: 'flex h-full min-h-0 flex-col gap-2.5 overflow-auto p-3 text-sm',
    children: [
      jsxs('div', {
        className: 'flex items-center justify-between gap-2',
        children: [
          jsx('div', { className: 'text-sm font-semibold', children: 'Host folders' }),
          jsxs('select', {
            className: 'max-w-[60%] rounded-[3px] border border-(--ui-stroke-secondary) bg-transparent px-2 py-1 text-xs',
            value: current,
            onChange: event => {
              setAgent(event.target.value)
            },
            children: agents.map(item =>
              jsx('option', {
                value: item.name,
                children: `${item.name} · ${(item.options || {}).profile || 'default'}`
              })
            )
          })
        ]
      }),
      summary
        ? jsx(StatusBanner, { summary })
        : jsx('div', {
            className: 'rounded-md border border-(--ui-stroke-secondary) p-2.5 text-xs text-(--ui-text-tertiary)',
            children: 'No hermes-desktop agent yet. Create one with `agent-manager agent create hermes-desktop --configure`.'
          }),
      jsx(AddFolder, { agent: current, onAdded: refresh }),
      active.length
        ? jsxs('div', {
            className: 'flex flex-col gap-1.5',
            children: [
              jsx('div', {
                className: 'text-xs font-medium',
                children: `Pending requests (${active.length})`
              }),
              ...active.map(request => jsx(RequestRow, { key: request.id, request, onDecided: refresh }))
            ]
          })
        : null,
      jsxs('div', {
        className: 'flex flex-col gap-1.5',
        children: [
          jsxs('div', {
            className: 'flex items-center justify-between',
            children: [
              jsx('div', { className: 'text-xs font-medium', children: `Attached directories (${mounts.length})` }),
              jsx(Button, { size: 'xs', variant: 'ghost', onClick: () => query.refetch(), children: 'Refresh' })
            ]
          }),
          mounts.length
            ? mounts.map(mount => jsx(MountRow, { agent: current, mount, target, onChanged: refresh }))
            : jsx('div', { className: 'text-xs text-(--ui-text-tertiary)', children: 'Nothing attached yet.' })
        ]
      }),
      jsxs('div', {
        className: 'flex flex-col gap-1.5',
        children: [
          jsx('div', { className: 'text-xs font-medium', children: `Request history (${decided.length})` }),
          shownDecided.length
            ? jsx('div', {
                className: 'flex flex-col gap-1.5',
                children: shownDecided.map(request =>
                  jsx(RequestRow, { key: request.id, request, onDecided: refresh })
                )
              })
            : jsx('div', {
                className: 'text-xs text-(--ui-text-tertiary)',
                children: 'Nothing decided yet: a pending request moves here.'
              }),
          hidden > 0
            ? jsx(Button, {
                size: 'xs',
                variant: 'ghost',
                onClick: () => setShowAll(true),
                children: `Show ${hidden} older`
              })
            : null
        ]
      }),
      compact ? null : jsx(Diagnostics, {})
    ]
  })
}

/** How long a decided card stays in the transcript; then the row goes away. */
const DECIDED_CARD_MS = 15_000

/** When the user decided on the request, in ms, or 0 while it is pending. */
function decidedAt(request) {
  if (!request || request.status === 'pending') return 0
  const seconds = Number(request.updated_at || request.created_at || 0)
  return seconds > 0 ? seconds * 1000 : 0
}

function RequestCard({ id }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [hidden, setHidden] = useState(false)
  const query = useQuery({
    queryKey: ['hostdirs', 'request', id],
    queryFn: () => rest(`/requests/${encodeURIComponent(id)}`),
    // A decided request never changes again, so the 2 s poll stops: it only
    // re-rendered the row (and the transcript follows a row that repaints).
    refetchInterval: q => (q.state.data?.request?.status === 'pending' ? 2000 : false),
    enabled: Boolean(id)
  })
  const request = query.data && query.data.request
  const settledAt = decidedAt(request)

  // The card is a message, so it scrolls with the history; after the decision it
  // has nothing left to say, and the mount itself is in the panel.
  useEffect(() => {
    if (!settledAt) {
      setHidden(false)
      return undefined
    }
    const left = settledAt + DECIDED_CARD_MS - Date.now()
    if (left <= 0) {
      setHidden(true)
      return undefined
    }
    setHidden(false)
    const timer = setTimeout(() => setHidden(true), left + 50)
    return () => clearTimeout(timer)
  }, [settledAt])

  if (!id) return jsx('div', { className: 'text-xs', children: 'host folder request: missing id' })
  if (query.isError) return jsx('div', { className: 'text-xs', children: `Host folder request: ${String(query.error)}` })
  if (!request) return jsx('div', { className: 'text-xs text-(--ui-text-tertiary)', children: 'Loading request…' })
  if (hidden) return null

  const decide = async (action, mode, path) => {
    setBusy(true)
    setError('')
    try {
      const result = await rest(`/requests/${encodeURIComponent(id)}/decision`, {
        method: 'POST',
        body: { action, mode, path }
      })
      if (!result.ok) setError(errorText(result))
      await invalidate(qc)
    } catch (e) {
      setError(String(e && e.message ? e.message : e))
    } finally {
      setBusy(false)
    }
  }

  const choose = async () => {
    const picked = await PICKER()
    if (picked && picked.path) await decide('approve', request.mode, picked.path)
  }

  if (request.status === 'pending') {
    return jsxs('div', {
      className: 'my-1 flex w-full flex-col gap-2 rounded-md border border-(--ui-stroke-secondary) p-3 text-xs',
      children: [
        jsxs('div', {
          className: 'flex flex-wrap items-center gap-2',
          children: [
            jsx(Badge, { variant: 'warn', size: 'xs', children: 'host folder' }),
            jsx('span', { className: 'font-medium', children: request.host_path }),
            jsx(Badge, { variant: request.mode === 'rw' ? 'warn' : 'outline', size: 'xs', children: request.mode === 'rw' ? 'read-write' : 'read-only' })
          ]
        }),
        request.reason ? jsx('div', { className: 'text-(--ui-text-tertiary)', children: request.reason }) : null,
        jsx('div', { className: 'text-(--ui-text-quaternary)', children: `agent ${request.agent} will see it inside its sandbox.` }),
        jsxs('div', {
          className: 'flex flex-wrap gap-1.5',
          children: [
            jsx(Button, { size: 'xs', variant: 'secondary', disabled: busy, onClick: () => decide('approve', 'ro'), children: 'Allow read-only' }),
            jsx(Button, { size: 'xs', variant: 'secondary', disabled: busy, onClick: () => decide('approve', 'rw'), children: 'Allow read-write' }),
            jsx(Button, { size: 'xs', variant: 'ghost', disabled: busy, onClick: () => decide('deny'), children: 'Deny' }),
            jsx(Button, { size: 'xs', variant: 'ghost', disabled: busy, onClick: choose, children: 'Choose another folder…' })
          ]
        }),
        error ? jsx('div', { className: 'text-(--dt-destructive)', children: error }) : null
      ]
    })
  }

  const tone = request.status === 'approved' ? 'success' : request.status === 'denied' ? 'muted' : 'destructive'
  const text =
    request.status === 'approved'
      ? `Approved: ${request.container_path || '(mount root)'}${request.warning ? ` — ${request.warning}` : ''}`
      : request.status === 'denied'
        ? `Denied: ${request.host_path}`
        : `Failed: ${request.error || 'unknown error'}`
  return jsxs('div', {
    className: 'my-1 flex w-full items-start gap-2 rounded-md border border-(--ui-stroke-secondary) p-3 text-xs',
    children: [
      jsx(Badge, { variant: tone, size: 'xs', children: request.status }),
      jsxs('div', {
        className: 'flex flex-col gap-1',
        children: [
          jsx('span', { className: 'font-medium', children: request.host_path }),
          jsx('span', { className: 'text-(--ui-text-tertiary)', children: text })
        ]
      })
    ]
  })
}

export default {
  id: 'hermes-host-dirs',
  name: 'Host folders',
  register(ctx) {
    API = (path, options) => ctx.rest(path, options)
    PICKER = async () => {
      const result = await ctx.files.requestFolder()
      return result && result.ok ? result.folder : null
    }

    ctx.register({
      id: 'page',
      area: ROUTES_AREA,
      data: { path: '/host-dirs' },
      render: () => jsx(HostDirsPage, {})
    })
    ctx.register({
      id: 'nav',
      area: SIDEBAR_NAV_AREA,
      data: { path: '/host-dirs', label: 'Host folders', codicon: 'folder' }
    })
    ctx.register({
      id: 'pane',
      area: 'panes',
      title: 'host folders',
      data: { placement: 'right', width: '320px' },
      render: () => jsx(HostDirsPage, { compact: true })
    })
    ctx.register({
      id: 'card',
      area: TRANSCRIPT_DIRECTIVE_AREA,
      data: {
        name: 'hostdirs',
        render: ({ attrs }) => jsx(RequestCard, { id: attrs.id })
      }
    })

    ctx.onDispose(() => {
      API = null
      PICKER = async () => null
    })

    const seen = new Set()
    ctx.setInterval(async () => {
      if (!API) return
      try {
        const result = await API('/requests?status=pending')
        for (const request of result.requests || []) {
          if (seen.has(request.id)) continue
          seen.add(request.id)
          host.notify({ kind: 'info', message: `Host folder request: ${request.host_path}` })
          if (typeof document !== 'undefined' && document.hidden) {
            try {
              ctx.os.notify({
                title: 'Hermes: host folder request',
                body: `${request.host_path} (${request.mode})`,
                activate: '/host-dirs'
              })
            } catch {
              /* older shell */
            }
          }
        }
      } catch {
        /* backend off or gateway reconnecting */
      }
    }, 5000)
  }
}
