'use client'

import { useEffect, useRef, useState } from 'react'
import { Modal, ModalFooter } from '../Modal'
import { Spinner } from '../Spinner'
import { HANDHELD_BUSY_ATTR } from '../handheld/HandheldNav'

interface Picker {
  picker_id: string
  name_en: string
  name_th: string | null
}
interface PickerOrder {
  order_id: string
  order_no: string
  store_code: string
  planned_pieces: number
  status: string
  assigned_time: string | null
}
interface Session {
  session_id: string
  started_at: string
}

const CHECKIN_API = '/api/handheld/pick-checkin'
const COMPLETION_API = '/api/handheld/picker-completions'
const LOCATION_API = '/api/handheld/pick-checkin/location'
const MESSAGES_API = '/api/handheld/pick-checkin/messages'
const LOCATION_PING_MS = 60_000
const MESSAGE_POLL_MS = 15_000

function mmss(totalSeconds: number) {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Pick Check-in: scanning the employee code both validates the Picker (active, has at least one
 * open order right now) and starts their Check-in session in one step -- no separate "scan order"
 * confirm screen, and no fixed sequence to work through: every open order shows at once and any
 * one of them can be picked to close, same freedom PickCompletionBoard already gave an office user
 * (this is its own, Handheld-only component rather than a third mode bolted onto that shared one,
 * so Check-in/GPS/the minimum-duration gate can't leak into the office-operated /pick-completion
 * page -- same reasoning PackHandheldBoard is its own component, separate from Pack's admin
 * screens).
 *
 * While checked in: a GPS ping goes up once a minute (no mention of this on screen -- just an
 * "On Process" indicator) for as long as any order stays open; closing the last one ends the
 * session and stops the pings automatically. HANDHELD_BUSY_ATTR is held the whole time so the
 * Handheld idle-return-to-menu feature doesn't kick a picker back to the menu mid-shift.
 */
export function PickCheckinBoard() {
  const scanInputRef = useRef<HTMLInputElement>(null)
  const [scanValue, setScanValue] = useState('')
  const [scanError, setScanError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const [picker, setPicker] = useState<Picker | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [orders, setOrders] = useState<PickerOrder[]>([])
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null)
  const [pending, setPending] = useState<'100_percent' | 'short' | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [done, setDone] = useState(false)
  const [incomingMessage, setIncomingMessage] = useState<string | null>(null)

  const locationTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  const messageTimer = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    if (!session) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [session])

  useEffect(() => {
    if (scanError) {
      scanInputRef.current?.focus()
      scanInputRef.current?.select()
    }
  }, [scanError])

  // Holds HANDHELD_BUSY_ATTR for the whole Check-in, not just while a submit is in flight, so the
  // idle guard never fires mid-round -- same pattern as PackHandheldBoard's own timer screen.
  useEffect(() => {
    if (session && !done) document.documentElement.setAttribute(HANDHELD_BUSY_ATTR, '1')
    else document.documentElement.removeAttribute(HANDHELD_BUSY_ATTR)
    return () => document.documentElement.removeAttribute(HANDHELD_BUSY_ATTR)
  }, [session, done])

  // One GPS ping right away, then every minute, for as long as this session is open. Silently
  // does nothing if location is unavailable or denied -- Check-in still works either way, it's
  // just not plotted on Live Picking Monitor's stall detection.
  useEffect(() => {
    if (!session || done) return
    function ping() {
      if (!navigator.geolocation || !session) return
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          fetch(LOCATION_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ session_id: session.session_id, lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
          }).catch(() => undefined)
        },
        () => undefined,
        { enableHighAccuracy: false, maximumAge: 30_000, timeout: 20_000 },
      )
    }
    ping()
    locationTimer.current = setInterval(ping, LOCATION_PING_MS)
    return () => {
      if (locationTimer.current) clearInterval(locationTimer.current)
      locationTimer.current = null
    }
  }, [session, done])

  // Poll for a short message from a Supervisor watching Live Picking Monitor -- delivered this
  // way (not true push), so it can take up to MESSAGE_POLL_MS to show up.
  useEffect(() => {
    if (!session || done) return
    async function poll() {
      try {
        const res = await fetch(`${MESSAGES_API}?session_id=${session!.session_id}`, { cache: 'no-store' })
        if (!res.ok) return
        const body = (await res.json()) as { messages: { id: string; message: string }[] }
        if (body.messages?.length > 0) setIncomingMessage(body.messages[body.messages.length - 1].message)
      } catch {
        /* offline -- try again next tick */
      }
    }
    poll()
    messageTimer.current = setInterval(poll, MESSAGE_POLL_MS)
    return () => {
      if (messageTimer.current) clearInterval(messageTimer.current)
      messageTimer.current = null
    }
  }, [session, done])

  async function checkIn() {
    const value = scanValue.trim().toUpperCase()
    if (!value) return
    setLoading(true)
    setScanError(null)
    const res = await fetch(CHECKIN_API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ picker_id: value }) })
    const body = await res.json()
    setLoading(false)
    if (!res.ok) {
      setScanError(body.error)
      return
    }
    setPicker(body.picker)
    setSession(body.session)
    setOrders(body.orders)
    setSelectedOrderId(null)
    setDone(false)
    setIncomingMessage(null)
    setScanValue('')
  }

  function resetToScan() {
    setPicker(null)
    setSession(null)
    setOrders([])
    setSelectedOrderId(null)
    setPending(null)
    setSubmitError(null)
    setDone(false)
    setIncomingMessage(null)
  }

  async function submit(result: '100_percent' | 'short') {
    if (!picker || !selectedOrderId) return
    setSubmitting(true)
    setSubmitError(null)
    const res = await fetch(COMPLETION_API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ order_id: selectedOrderId, picker_id: picker.picker_id, result }) })
    const body = await res.json()
    if (!res.ok) {
      setSubmitting(false)
      setPending(null)
      setSubmitError(body.error)
      return
    }
    const refreshRes = await fetch(`${COMPLETION_API}?picker_id=${encodeURIComponent(picker.picker_id)}`)
    const refreshBody = await refreshRes.json()
    setOrders(refreshRes.ok ? refreshBody.orders : [])
    setSelectedOrderId(null)
    setSubmitting(false)
    setPending(null)
    if (refreshRes.ok && refreshBody.orders.length === 0) setDone(true)
  }

  const displayName = picker ? picker.name_th || picker.name_en : ''
  const elapsedSec = session ? (now - new Date(session.started_at).getTime()) / 1000 : 0

  if (!picker || !session) {
    return (
      <div className="page-body" style={{ gap: 16 }}>
        <div className="card">
          <div className="card-title">Scan รหัสพนักงาน</div>
          <div className="card-subtitle" style={{ marginBottom: 12 }}>
            ตรวจสอบสิทธิ์ + งานที่มอบหมายอัตโนมัติ · ผ่านแล้ว = Check-in ทันที
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              ref={scanInputRef}
              className="control"
              placeholder="Scan หรือพิมพ์รหัสพนักงาน…"
              value={scanValue}
              onChange={(e) => setScanValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && checkIn()}
              style={{ flex: '1 1 240px', maxWidth: 320, fontSize: 16, padding: '12px 14px' }}
              autoFocus
            />
            <button className="btn btn-primary" style={{ padding: '12px 24px', fontSize: 15 }} disabled={loading} onClick={checkIn}>
              {loading && <Spinner />}
              {loading ? 'กำลังตรวจสอบ…' : 'Check-in'}
            </button>
          </div>
          {scanError && <div style={{ marginTop: 10, fontSize: 12, color: 'var(--color-danger)' }}>{scanError}</div>}
        </div>
      </div>
    )
  }

  if (done) {
    return (
      <div className="page-body" style={{ gap: 16 }}>
        <div className="card" style={{ background: 'var(--color-success-bg)', borderColor: 'var(--color-success-border)' }}>
          <div style={{ fontWeight: 700, color: 'var(--color-success-dark)' }}>✓ ปิดงานครบทุก Order ในรอบนี้แล้ว</div>
          <div style={{ fontSize: 13, color: 'var(--color-success-dark)' }}>ออกจาก Check-in อัตโนมัติ</div>
        </div>
        <button className="btn btn-secondary" onClick={resetToScan}>
          ↩ Scan รหัสพนักงานใหม่
        </button>
      </div>
    )
  }

  const selected = orders.find((o) => o.order_id === selectedOrderId) ?? null

  return (
    <div style={{ position: 'relative', flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div className="page-body" style={{ gap: 12, flex: 1, minHeight: 0 }}>
        <div className="card" style={{ flex: 'none' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 17, fontWeight: 700 }}>
                {displayName} <span style={{ fontWeight: 400, color: '#6B7280', fontSize: 13 }}>({picker.picker_id})</span>
              </div>
            </div>
            <div style={{ marginLeft: 'auto', fontSize: 34, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{mmss(elapsedSec)}</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--color-success)', animation: 'btm-pulse 1.4s infinite' }} />
            <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', fontWeight: 600 }}>On Process</span>
            <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--color-text-secondary)' }}>เหลือ {orders.length} order</span>
          </div>
          <style>{'@keyframes btm-pulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }'}</style>
        </div>

        {incomingMessage && (
          <div className="card" style={{ flex: 'none', background: 'var(--color-info-bg)', borderColor: 'var(--color-info)', display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <div style={{ flex: 1, fontSize: 13.5 }}>
              <div style={{ fontWeight: 700, marginBottom: 2 }}>ข้อความจาก Supervisor</div>
              {incomingMessage}
            </div>
            <button className="btn btn-secondary btn-sm" onClick={() => setIncomingMessage(null)}>
              ปิด
            </button>
          </div>
        )}

        {submitError && (
          <div className="card" style={{ flex: 'none', padding: '10px 14px', color: 'var(--color-danger)', fontSize: 12.5 }}>
            {submitError}
          </div>
        )}

        {/* Only this list scrolls -- the Completed / Completed with Short buttons below stay in
            place no matter how many orders are in the round, so they never need a scroll to reach. */}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {orders.map((o) => (
            <button
              key={o.order_id}
              type="button"
              onClick={() => setSelectedOrderId(o.order_id === selectedOrderId ? null : o.order_id)}
              className="card"
              style={{
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 16,
                flexWrap: 'wrap',
                padding: '14px 18px',
                width: '100%',
                textAlign: 'left',
                cursor: 'pointer',
                font: 'inherit',
                color: 'inherit',
                borderWidth: o.order_id === selectedOrderId ? 2 : 1,
                borderColor: o.order_id === selectedOrderId ? 'var(--color-info)' : undefined,
                background: o.order_id === selectedOrderId ? 'var(--color-info-bg)' : undefined,
              }}
            >
              <div style={{ flex: '1 1 160px' }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{o.order_no}</div>
                <div style={{ fontSize: 12, color: '#6B7280' }}>{o.store_code}</div>
              </div>
              <div style={{ flex: '0 0 auto', textAlign: 'center' }}>
                <div style={{ fontSize: 17, fontWeight: 700 }}>{o.planned_pieces}</div>
                <div style={{ fontSize: 11, color: '#6B7280' }}>ชิ้นตามแผน</div>
              </div>
            </button>
          ))}
        </div>

        <div style={{ flex: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', textAlign: 'center' }}>{selected ? <>เลือกแล้ว: <b style={{ color: 'var(--color-text)' }}>{selected.order_no}</b></> : 'แตะเลือก order ที่จะปิดก่อน'}</div>
          <button className="btn btn-success" style={{ height: 50, fontSize: 15 }} disabled={!selectedOrderId || submitting} onClick={() => setPending('100_percent')}>
            Completed
          </button>
          <button className="btn btn-warning" style={{ height: 50, fontSize: 15 }} disabled={!selectedOrderId || submitting} onClick={() => setPending('short')}>
            Completed with Short
          </button>
          <button className="btn btn-secondary" onClick={resetToScan}>
            ↩ Scan รหัสพนักงานใหม่
          </button>
        </div>
      </div>

      {pending && selected && (
        <Modal title={pending === '100_percent' ? 'Confirm Completed?' : 'Confirm Completed with Short?'} subtitle="ยืนยันผลการหยิบ" onSubmit={() => submit(pending)}>
          <div className="modal-body">
            Order {selected.order_no}
            {pending === '100_percent' ? ' จะถูกบันทึกว่าหยิบครบ และส่งต่อไปหน้า Admin Verification' : ' จะถูกบันทึกว่าหยิบไม่ครบ และส่งต่อไปหน้า Admin Verification เพื่อบันทึกจำนวนและสาเหตุที่ไม่ครบ'} · แก้ไขภายหลังไม่ได้
          </div>
          <ModalFooter>
            <button type="button" className="modal-footer-btn btn-secondary" onClick={() => setPending(null)}>
              Cancel
            </button>
            <button type="submit" className={`modal-footer-btn ${pending === '100_percent' ? 'btn-success' : 'btn-warning'}`} style={{ minWidth: 190, border: 0 }} disabled={submitting} autoFocus>
              {submitting && <Spinner />}
              {submitting ? 'Submitting…' : 'Confirm & submit'}
            </button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  )
}
