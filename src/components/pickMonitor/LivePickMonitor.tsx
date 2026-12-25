'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Modal, ModalFooter } from '../Modal'
import { Spinner } from '../Spinner'
import { apiFetch } from '../../lib/apiFetch'
import { PICK_AGE_COLOR } from '../../lib/alertColors'
import { pickAgeBand, type PickAgeBand, type PickAgeThresholds } from '../../lib/pickSlaBand'
import type { LiveCheckin } from '../../lib/queries/pickMonitor'

const PER_ROW = 10

function mmss(totalSeconds: number) {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** Same trash icon as Cancel Order's own row action (src/components/orderPool/CancelOrderPanel.tsx). */
function TrashIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
    </svg>
  )
}

type Filter = 'all' | PickAgeBand
type MonitorView = 'menu' | 'message' | 'unassign'
interface PickerOrder {
  order_id: string
  order_no: string
  store_code: string
  planned_pieces: number
}

/** Small badge counting how many rounds (fresh assignment_batches) this picker has had today --
 * same figure Picker Productivity's own ROUND column shows. */
function RoundsBadge({ n }: { n: number }) {
  return (
    <span
      title={`เข้ารับงานวันนี้ ${n.toLocaleString()} รอบ`}
      style={{ position: 'absolute', bottom: 4, right: 4, minWidth: 16, height: 16, padding: '0 4px', borderRadius: 999, background: '#6B7280', color: '#fff', fontSize: 10, fontWeight: 700, lineHeight: '16px', textAlign: 'center' }}
    >
      {n}
    </span>
  )
}

/**
 * Live Picking Monitor: every Picker who currently has at least one open order, as one tile,
 * coloured by how long their OLDEST still-open order has waited since being assigned
 * (Configuration > Picking SLA & Alerts, order_sla.*) -- green/yellow/orange/red, the exact same
 * thresholds Orders/Backlog/Operations Dashboard already age an order by, so a Pick tile reads
 * consistently with every other page instead of inventing its own scale. Not a tracked "Check-in"
 * session (removed along with GPS-stall detection -- mobile location accuracy, ~15-30m, turned out
 * the same scale as real in-aisle movement ~2-20m apart, so it couldn't reliably tell "stalled"
 * apart from "actively picking nearby"): a picker appears the moment Admin assigns them work and
 * drops off the moment their last open order closes (manually, or automatically if it carried over
 * from a previous day uncancelled -- see src/lib/orderUnassign.ts). Clicking a tile opens a small
 * menu: Unassign order(s) (pulls work back to the pool for someone else), send a short message
 * (delivered by the Handheld's own poll, not instant -- see /api/pick-checkin/messages), or back.
 */
export function LivePickMonitor({ checkins, ageThresholds, canManage }: { checkins: LiveCheckin[]; ageThresholds: PickAgeThresholds; canManage: boolean }) {
  const router = useRouter()
  const [isRefreshing, startRefresh] = useTransition()
  const [now, setNow] = useState(Date.now())
  const [filter, setFilter] = useState<Filter>('all')
  const [selected, setSelected] = useState<LiveCheckin | null>(null)
  const [view, setView] = useState<MonitorView>('menu')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [orders, setOrders] = useState<PickerOrder[] | null>(null)
  const [ordersLoading, setOrdersLoading] = useState(false)
  const [unassigningId, setUnassigningId] = useState<string | null>(null)

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  // Ticks off the oldest open order's absolute assigned_time (like Live Packing Monitor's own
  // timers), so a tile keeps aging toward yellow/orange/red every second between server refreshes
  // instead of looking frozen until the next poll.
  function orderAgeMinutes(c: LiveCheckin): number | null {
    if (c.oldestAssignedTime === null) return null
    return Math.max(0, (now - new Date(c.oldestAssignedTime).getTime()) / 60_000)
  }
  const bandOf = (c: LiveCheckin): PickAgeBand => pickAgeBand(orderAgeMinutes(c), ageThresholds)

  const sorted = useMemo(() => [...checkins].sort((a, b) => a.pickerName.localeCompare(b.pickerName, undefined, { numeric: true })), [checkins])
  const counts = { green: 0, yellow: 0, orange: 0, red: 0 }
  for (const c of sorted) counts[bandOf(c)]++

  function openTile(c: LiveCheckin) {
    setError(null)
    setMessage('')
    setOrders(null)
    setView('menu')
    setSelected(c)
  }

  function closeModal() {
    setSelected(null)
    setView('menu')
    setOrders(null)
    setError(null)
  }

  async function openUnassignView() {
    if (!selected) return
    setView('unassign')
    setError(null)
    setOrdersLoading(true)
    try {
      const res = await apiFetch(`/api/picker-completions?picker_id=${encodeURIComponent(selected.picker_id)}`)
      const body = await res.json()
      if (!res.ok) throw new Error(body.error)
      setOrders(body.orders ?? [])
    } catch (e) {
      setError((e as Error).message)
      setOrders([])
    } finally {
      setOrdersLoading(false)
    }
  }

  async function unassignOne(orderId: string) {
    setUnassigningId(orderId)
    setError(null)
    try {
      const res = await apiFetch(`/api/orders/${orderId}/unassign`, { method: 'POST' })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error)
      setOrders((prev) => {
        const next = (prev ?? []).filter((o) => o.order_id !== orderId)
        if (next.length === 0) startRefresh(() => router.refresh())
        return next
      })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setUnassigningId(null)
    }
  }

  async function unassignAll() {
    if (!orders || orders.length === 0) return
    setBusy(true)
    setError(null)
    const results = await Promise.all(orders.map((o) => apiFetch(`/api/orders/${o.order_id}/unassign`, { method: 'POST' }).then(async (res) => ({ order: o, ok: res.ok, body: await res.json() }))))
    const failed = results.filter((r) => !r.ok)
    setOrders(failed.map((r) => r.order))
    setBusy(false)
    if (failed.length > 0) setError(`ยกเลิกไม่สำเร็จ ${failed.length} order: ${failed[0].body.error}`)
    startRefresh(() => router.refresh())
    if (failed.length === 0) closeModal()
  }

  async function sendMessage() {
    if (!selected || !message.trim()) return
    setBusy(true)
    setError(null)
    try {
      const res = await apiFetch('/api/pick-checkin/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ picker_id: selected.picker_id, message: message.trim() }) })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error)
      setMessage('')
      closeModal()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const chips: { key: Filter; color: string; text: string; n: number }[] = [
    { key: 'all', color: '', text: 'ทั้งหมด', n: sorted.length },
    { key: 'green', color: PICK_AGE_COLOR.green, text: `< ${ageThresholds.warningMinutes} นาที`, n: counts.green },
    { key: 'yellow', color: PICK_AGE_COLOR.yellow, text: `${ageThresholds.warningMinutes}-${ageThresholds.overdueMinutes - 1} นาที`, n: counts.yellow },
    { key: 'orange', color: PICK_AGE_COLOR.orange, text: `${ageThresholds.overdueMinutes}-${ageThresholds.criticalMinutes - 1} นาที`, n: counts.orange },
    { key: 'red', color: PICK_AGE_COLOR.red, text: `≥ ${ageThresholds.criticalMinutes} นาที`, n: counts.red },
  ]

  return (
    <div className="page-body" style={{ padding: '18px 24px', gap: 14 }}>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
          <span className="card-title">Live Picking Monitor</span>
          <span className="card-subtitle">Picker ที่มีงานค้างอยู่ {sorted.length.toLocaleString()} คน</span>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '10px 0 12px' }}>
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => setFilter(c.key)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12.5,
                padding: '5px 12px',
                borderRadius: 999,
                cursor: 'pointer',
                fontFamily: 'inherit',
                border: `1px solid ${filter === c.key ? 'var(--color-text)' : 'var(--color-border)'}`,
                background: filter === c.key ? 'var(--color-bg-subtle, #F3F4F6)' : 'transparent',
                fontWeight: filter === c.key ? 700 : 500,
              }}
            >
              {c.color && <span style={{ width: 9, height: 9, borderRadius: '50%', background: c.color }} />}
              {c.text} <b>{c.n.toLocaleString()}</b>
            </button>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${PER_ROW}, minmax(0, 1fr))`, gap: 6 }}>
          {sorted.map((c) => {
            const band = bandOf(c)
            const dim = filter !== 'all' && band !== filter
            const color = PICK_AGE_COLOR[band]
            const ageMinutes = orderAgeMinutes(c)
            return (
              <button
                key={c.picker_id}
                type="button"
                onClick={() => openTile(c)}
                title={`${c.pickerName} · ${c.openOrders} order`}
                style={{ display: 'flex', flexDirection: 'column', position: 'relative', opacity: dim ? 0.25 : 1, minHeight: 92, borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-surface, #fff)', padding: 0, overflow: 'hidden', cursor: 'pointer', textAlign: 'center', fontFamily: 'inherit', color: 'inherit' }}
              >
                <div style={{ background: color, height: 8 }} />
                <div style={{ fontWeight: 700, fontSize: 13, marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', padding: '0 4px' }}>{c.pickerName}</div>
                <div style={{ fontSize: 10.5, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', padding: '0 4px' }}>{c.zones.length ? c.zones.join(', ') : '—'}</div>
                <div style={{ fontSize: 14, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: band === 'green' ? undefined : color }}>{ageMinutes === null ? '—' : mmss(ageMinutes * 60)}</div>
                <div style={{ fontSize: 10.5, color: 'var(--color-text-secondary)', padding: '0 4px 4px' }}>{c.openOrders} order ค้าง</div>
                <RoundsBadge n={c.roundsToday} />
              </button>
            )
          })}
          {sorted.length === 0 && <div style={{ gridColumn: '1 / -1', color: 'var(--color-text-secondary)', fontSize: 13 }}>ยังไม่มี Picker ที่มีงานค้างอยู่ตอนนี้</div>}
        </div>
        {sorted.length > 0 && <div style={{ marginTop: 10, fontSize: 12, color: 'var(--color-text-secondary)' }}>กดที่การ์ดเพื่อดูรายละเอียด{canManage ? ' จัดการการมอบหมาย หรือส่งข้อความ' : ''}</div>}
      </div>

      {selected && (
        <Modal
          title={`${selected.pickerName} (${selected.picker_id})`}
          subtitle={view === 'unassign' ? 'ยกเลิกการมอบหมาย Order' : view === 'message' ? 'ส่งข้อความ' : 'รายละเอียดงานที่ค้างอยู่'}
          onSubmit={view === 'message' ? sendMessage : undefined}
        >
          {view === 'menu' && (
            <>
              <div className="modal-body" style={{ display: 'grid', gridTemplateColumns: '120px 1fr', rowGap: 6, fontSize: 13.5 }}>
                <span style={{ color: 'var(--color-text-secondary)' }}>Zone</span>
                <span>{selected.zones.length ? selected.zones.join(', ') : '—'}</span>
                <span style={{ color: 'var(--color-text-secondary)' }}>Order ค้างอยู่</span>
                <span>{selected.openOrders}</span>
                <span style={{ color: 'var(--color-text-secondary)' }}>Order ค้างนานสุด</span>
                <span style={{ fontWeight: 700, color: bandOf(selected) === 'green' ? undefined : PICK_AGE_COLOR[bandOf(selected)] }}>{orderAgeMinutes(selected) === null ? 'ไม่มี (เป็น Order Consolidate ทั้งหมด)' : mmss(orderAgeMinutes(selected)! * 60)}</span>
                <span style={{ color: 'var(--color-text-secondary)' }}>เข้ารับงานวันนี้</span>
                <span>{selected.roundsToday.toLocaleString()} รอบ</span>
              </div>
              <ModalFooter>
                <button type="button" className="modal-footer-btn btn-secondary" onClick={closeModal}>
                  ย้อนกลับ
                </button>
                {canManage && (
                  <button type="button" className="modal-footer-btn btn-primary" style={{ border: 0 }} onClick={openUnassignView}>
                    ยกเลิกมอบหมาย Order
                  </button>
                )}
                {canManage && (
                  <button type="button" className="modal-footer-btn btn-success" style={{ border: 0 }} onClick={() => setView('message')}>
                    ส่งข้อความ
                  </button>
                )}
              </ModalFooter>
            </>
          )}

          {view === 'message' && (
            <>
              <div style={{ padding: '12px 24px 0' }}>
                <div style={{ fontSize: 12.5, marginBottom: 8, color: 'var(--color-text-secondary)' }}>ส่งข้อความถึงจอ Handheld ของ Picker คนนี้ (ขึ้นภายในประมาณ 10-15 วินาที)</div>
                <textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="เช่น ติดปัญหาอะไรหรือเปล่าครับ แจ้งเราด้วย"
                  maxLength={500}
                  autoFocus
                  style={{ width: '100%', minHeight: 64, border: '1px solid var(--color-border)', borderRadius: 8, padding: '10px 12px', fontSize: 13.5, fontFamily: 'inherit' }}
                />
                {error && <div style={{ marginTop: 6, fontSize: 12, color: 'var(--color-danger)' }}>{error}</div>}
              </div>
              <ModalFooter>
                <button type="button" className="modal-footer-btn btn-secondary" onClick={() => setView('menu')}>
                  ← กลับ
                </button>
                <button type="submit" className="modal-footer-btn btn-success" style={{ minWidth: 150, border: 0 }} disabled={!message.trim() || busy}>
                  {busy && <Spinner />}
                  ส่งข้อความ
                </button>
              </ModalFooter>
            </>
          )}

          {view === 'unassign' && (
            <>
              <div style={{ padding: '12px 24px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12.5, color: 'var(--color-text-secondary)' }}>Order จะกลับไปเป็น &quot;รอมอบหมายงาน&quot; ให้คนอื่น Assign ใหม่ได้ ไม่นับเป็นรอบงานของ Picker คนนี้</div>
                {error && <div style={{ fontSize: 12, color: 'var(--color-danger)' }}>{error}</div>}
                {ordersLoading && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--color-text-secondary)' }}>
                    <Spinner /> กำลังโหลด…
                  </div>
                )}
                {!ordersLoading && orders && orders.length > 0 && (
                  <button type="button" className="btn btn-danger" style={{ height: 42 }} disabled={busy || isRefreshing} onClick={unassignAll}>
                    {(busy || isRefreshing) && <Spinner />}
                    ยกเลิกทั้งหมด ({orders.length})
                  </button>
                )}
                {!ordersLoading && orders && orders.length === 0 && <div style={{ fontSize: 13, color: 'var(--color-text-secondary)' }}>ไม่มี Order ค้างอยู่แล้ว</div>}
                {!ordersLoading && orders && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 320, overflowY: 'auto' }}>
                    {orders.map((o) => (
                      <div key={o.order_id} style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1px solid var(--color-border)', borderRadius: 8, padding: '8px 10px' }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 13.5 }}>{o.order_no}</div>
                          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                            {o.store_code} · {o.planned_pieces.toLocaleString()} ชิ้น
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-danger-outline btn-sm"
                          disabled={busy || isRefreshing || unassigningId === o.order_id}
                          onClick={() => unassignOne(o.order_id)}
                          title={`ยกเลิกมอบหมาย Order ${o.order_no}`}
                          aria-label={`ยกเลิกมอบหมาย Order ${o.order_no}`}
                        >
                          {unassigningId === o.order_id ? <Spinner /> : <TrashIcon />}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <ModalFooter>
                <button type="button" className="modal-footer-btn btn-secondary" onClick={() => setView('menu')}>
                  ← กลับ
                </button>
                <button type="button" className="modal-footer-btn btn-secondary" onClick={closeModal}>
                  ปิด
                </button>
              </ModalFooter>
            </>
          )}
        </Modal>
      )}
    </div>
  )
}
