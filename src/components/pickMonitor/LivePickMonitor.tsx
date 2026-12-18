'use client'

import { useEffect, useMemo, useState } from 'react'
import { Modal, ModalFooter } from '../Modal'
import { Spinner } from '../Spinner'
import { apiFetch } from '../../lib/apiFetch'
import { RISK_COLOR } from '../../lib/alertColors'
import { pickStallBand, type PickStallBand } from '../../lib/pickStallBand'
import type { LiveCheckin } from '../../lib/queries/pickMonitor'

const PER_ROW = 10

function mmss(totalSeconds: number) {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** Corner mark on a tile whose picker has been stalled long enough to alert -- same visual as Live
 * Packing Monitor's open-issue mark. */
function AlertMark() {
  return (
    <span
      title="หยุดนิ่งนานเกินเกณฑ์ที่ตั้งไว้"
      style={{ position: 'absolute', top: 10, right: 4, width: 20, height: 20, borderRadius: '50%', background: '#DC2626', color: '#fff', fontSize: 12, fontWeight: 700, lineHeight: '20px', textAlign: 'center', boxShadow: '0 0 0 2px #fff' }}
    >
      !
    </span>
  )
}

/**
 * Live Picking Monitor: every checked-in Picker as one tile, coloured by how long their GPS
 * position has gone unmoved (Configuration > Pick Check-in) -- green/yellow/red, same mechanics as
 * Live Packing Monitor's time bands, just against a single stall-alert threshold instead of two
 * configured numbers (yellow sits at half the red/alert minutes -- see pickStallBand). A picker
 * who just checked in and has no GPS ping yet reads as green (nothing to flag yet). Clicking a
 * tile opens its detail + a short message sent to that Picker's own Handheld, delivered by its own
 * poll (not instant) -- see /api/pick-checkin/messages.
 */
export function LivePickMonitor({ checkins, stallAlertMinutes, canMessage }: { checkins: LiveCheckin[]; stallAlertMinutes: number; canMessage: boolean }) {
  const [now, setNow] = useState(Date.now())
  const [filter, setFilter] = useState<'all' | PickStallBand>('all')
  const [selected, setSelected] = useState<LiveCheckin | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  // Ticks off each picker's absolute stalledSince timestamp (like Live Packing Monitor's own
  // timers), so a tile keeps advancing toward yellow/red every second between server refreshes
  // instead of looking frozen until the next poll.
  function liveStalledMinutes(c: LiveCheckin): number | null {
    if (c.stalledSince === null) return null
    return Math.max(0, (now - new Date(c.stalledSince).getTime()) / 60_000)
  }
  const bandOf = (c: LiveCheckin): PickStallBand => pickStallBand(liveStalledMinutes(c), stallAlertMinutes)

  const sorted = useMemo(() => [...checkins].sort((a, b) => a.pickerName.localeCompare(b.pickerName, undefined, { numeric: true })), [checkins])
  const counts = { green: 0, yellow: 0, red: 0 }
  for (const c of sorted) counts[bandOf(c)]++

  async function sendMessage() {
    if (!selected || !message.trim()) return
    setBusy(true)
    setError(null)
    try {
      const res = await apiFetch('/api/pick-checkin/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ picker_id: selected.picker_id, message: message.trim() }) })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error)
      setSent(true)
      setMessage('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const chips: { key: 'all' | PickStallBand; color?: string; text: string; n: number }[] = [
    { key: 'all', text: 'ทั้งหมด', n: sorted.length },
    { key: 'green', color: RISK_COLOR.green, text: 'ปกติ', n: counts.green },
    { key: 'yellow', color: RISK_COLOR.yellow, text: 'เริ่มช้า', n: counts.yellow },
    { key: 'red', color: RISK_COLOR.red, text: `แจ้งเตือน (≥${stallAlertMinutes} นาที)`, n: counts.red },
  ]

  return (
    <div className="page-body" style={{ padding: '18px 24px', gap: 14 }}>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
          <span className="card-title">Live Picking Monitor</span>
          <span className="card-subtitle">Picker ที่กำลัง Check-in {sorted.length.toLocaleString()} คน</span>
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
            const color = RISK_COLOR[band]
            const minutes = liveStalledMinutes(c)
            return (
              <button
                key={c.session_id}
                type="button"
                onClick={() => {
                  setError(null)
                  setSent(false)
                  setMessage('')
                  setSelected(c)
                }}
                title={`${c.pickerName} · ${c.openOrders} order`}
                style={{ display: 'flex', flexDirection: 'column', position: 'relative', opacity: dim ? 0.25 : 1, minHeight: 92, borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-surface, #fff)', padding: 0, overflow: 'hidden', cursor: 'pointer', textAlign: 'center', fontFamily: 'inherit', color: 'inherit' }}
              >
                <div style={{ background: color, height: 8 }} />
                {band === 'red' && <AlertMark />}
                <div style={{ fontWeight: 700, fontSize: 13, marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', padding: '0 4px' }}>{c.pickerName}</div>
                <div style={{ fontSize: 14, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: band === 'green' ? undefined : color }}>{minutes === null ? '—' : mmss(minutes * 60)}</div>
                <div style={{ fontSize: 10.5, color: 'var(--color-text-secondary)', padding: '0 4px 4px' }}>{c.openOrders} order ค้าง</div>
              </button>
            )
          })}
          {sorted.length === 0 && <div style={{ gridColumn: '1 / -1', color: 'var(--color-text-secondary)', fontSize: 13 }}>ยังไม่มี Picker ที่ Check-in อยู่ตอนนี้</div>}
        </div>
        {sorted.length > 0 && <div style={{ marginTop: 10, fontSize: 12, color: 'var(--color-text-secondary)' }}>กดที่การ์ดเพื่อดูรายละเอียด{canMessage ? ' และส่งข้อความถึง Picker คนนั้น' : ''}</div>}
      </div>

      {selected && (
        <Modal title={`${selected.pickerName} (${selected.picker_id})`} subtitle="รายละเอียด Check-in" onSubmit={canMessage ? sendMessage : undefined}>
          <div className="modal-body" style={{ display: 'grid', gridTemplateColumns: '120px 1fr', rowGap: 6, fontSize: 13.5 }}>
            <span style={{ color: 'var(--color-text-secondary)' }}>Check-in ตั้งแต่</span>
            <span>{new Date(selected.started_at).toLocaleString('th-TH', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
            <span style={{ color: 'var(--color-text-secondary)' }}>Order ค้างอยู่</span>
            <span>{selected.openOrders}</span>
            <span style={{ color: 'var(--color-text-secondary)' }}>หยุดนิ่งมา</span>
            <span style={{ fontWeight: 700, color: bandOf(selected) === 'green' ? undefined : RISK_COLOR[bandOf(selected)] }}>{liveStalledMinutes(selected) === null ? 'ยังไม่มีสัญญาณตำแหน่ง' : mmss(liveStalledMinutes(selected)! * 60)}</span>
          </div>
          {canMessage && (
            <div style={{ padding: '12px 24px 0' }}>
              <div style={{ fontSize: 12.5, marginBottom: 8, color: 'var(--color-text-secondary)' }}>ส่งข้อความถึงจอ Handheld ของ Picker คนนี้ (ขึ้นภายในประมาณ 10-15 วินาที)</div>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="เช่น ติดปัญหาอะไรหรือเปล่าครับ แจ้งเราด้วย"
                maxLength={500}
                style={{ width: '100%', minHeight: 64, border: '1px solid var(--color-border)', borderRadius: 8, padding: '10px 12px', fontSize: 13.5, fontFamily: 'inherit' }}
              />
              {sent && <div style={{ marginTop: 6, fontSize: 12, color: 'var(--color-success-dark, #15803D)' }}>✓ ส่งแล้ว</div>}
              {error && <div style={{ marginTop: 6, fontSize: 12, color: 'var(--color-danger)' }}>{error}</div>}
            </div>
          )}
          <ModalFooter>
            <button type="button" className="modal-footer-btn btn-secondary" onClick={() => setSelected(null)}>
              Close
            </button>
            {canMessage && (
              <button type="submit" className="modal-footer-btn btn-primary" style={{ minWidth: 150, border: 0 }} disabled={!message.trim() || busy}>
                {busy && <Spinner />}
                ส่งข้อความ
              </button>
            )}
          </ModalFooter>
        </Modal>
      )}
    </div>
  )
}
