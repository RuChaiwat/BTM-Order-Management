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

const CHECKIN_API = '/api/handheld/pick-checkin'
const COMPLETION_API = '/api/handheld/picker-completions'
const MESSAGES_API = '/api/handheld/pick-checkin/messages'
const MESSAGE_POLL_MS = 15_000

function mmss(totalSeconds: number) {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Pick Check-in: scanning the employee code just validates the Picker (active, has at least one
 * open order right now) and shows their open order list -- no tracked session, no separate "scan
 * order" step: the picker already knows their orders from Work Assignment, and every open one
 * shows at once regardless of which assignment_batch it came from, so a round isn't tied to one
 * single batch id, and any one of them can be picked to close (this is its own, Handheld-only
 * component rather than a third mode bolted onto PickCompletionBoard, so the minimum-duration gate
 * can't leak into the office-operated /pick-completion page -- same reasoning PackHandheldBoard is
 * its own component, separate from Pack's admin screens).
 *
 * (A tracked Check-in session with GPS-stall detection was tried here and removed -- mobile
 * location accuracy turned out too coarse, same scale as real in-aisle movement, to tell "stalled"
 * apart from "actively picking nearby" without false alarms. Live Picking Monitor now shows every
 * Picker with an open order directly, no session needed, and colours a tile by order age instead.)
 * Each order shows its own running time since Admin assigned it, live -- the minimum-duration gate
 * (submitPickerCompletion) is checked against that same assigned_time. HANDHELD_BUSY_ATTR is held
 * for as long as the order list is showing, so the Handheld idle-return-to-menu feature doesn't
 * kick a picker back to the menu mid-round.
 */
export function PickCheckinBoard() {
  const scanInputRef = useRef<HTMLInputElement>(null)
  const [scanValue, setScanValue] = useState('')
  const [scanError, setScanError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const [picker, setPicker] = useState<Picker | null>(null)
  const [orders, setOrders] = useState<PickerOrder[]>([])
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null)
  const [pending, setPending] = useState<'100_percent' | 'short' | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [done, setDone] = useState(false)
  const [incomingMessage, setIncomingMessage] = useState<string | null>(null)

  const messageTimer = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    if (!picker) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [picker])

  useEffect(() => {
    if (scanError) {
      scanInputRef.current?.focus()
      scanInputRef.current?.select()
    }
  }, [scanError])

  // Holds HANDHELD_BUSY_ATTR for as long as the order list is showing, not just while a submit is
  // in flight, so the idle guard never fires mid-round -- same pattern as PackHandheldBoard's own
  // timer screen.
  useEffect(() => {
    if (picker && !done) document.documentElement.setAttribute(HANDHELD_BUSY_ATTR, '1')
    else document.documentElement.removeAttribute(HANDHELD_BUSY_ATTR)
    return () => document.documentElement.removeAttribute(HANDHELD_BUSY_ATTR)
  }, [picker, done])

  // Poll for a short message from a Supervisor watching Live Picking Monitor -- delivered this
  // way (not true push), so it can take up to MESSAGE_POLL_MS to show up.
  useEffect(() => {
    if (!picker || done) return
    async function poll() {
      try {
        const res = await fetch(`${MESSAGES_API}?picker_id=${encodeURIComponent(picker!.picker_id)}`, { cache: 'no-store' })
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
  }, [picker, done])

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
    setOrders(body.orders)
    setSelectedOrderId(null)
    setDone(false)
    setIncomingMessage(null)
    setScanValue('')
  }

  function resetToScan() {
    setPicker(null)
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

  if (!picker) {
    return (
      <div className="page-body" style={{ gap: 16 }}>
        <div className="card">
          <div className="card-title">Scan รหัสพนักงาน</div>
          <div className="card-subtitle" style={{ marginBottom: 12 }}>
            ตรวจสอบสิทธิ์ + แสดงงานที่มอบหมายอัตโนมัติ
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
              {loading ? 'กำลังตรวจสอบ…' : 'ตกลง'}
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
            <div style={{ fontSize: 17, fontWeight: 700 }}>
              {displayName} <span style={{ fontWeight: 400, color: '#6B7280', fontSize: 13 }}>({picker.picker_id})</span>
            </div>
            <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--color-text-secondary)' }}>เหลือ {orders.length} order</span>
          </div>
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
          {orders.map((o) => {
            const elapsedSec = o.assigned_time ? Math.max(0, (now - new Date(o.assigned_time).getTime()) / 1000) : null
            return (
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
                <div style={{ flex: '0 0 auto', textAlign: 'center' }}>
                  <div style={{ fontSize: 17, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{elapsedSec === null ? '—' : mmss(elapsedSec)}</div>
                  <div style={{ fontSize: 11, color: '#6B7280' }}>นับจากมอบหมาย</div>
                </div>
              </button>
            )
          })}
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
