import { useState, type FormEvent } from 'react'
import type { AnalyzeResponse, CreateAlertRequest } from '@fogahead/contracts'

interface AlertSignupProps {
  data: AnalyzeResponse
  departureIso: string
}

function getApiBase(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '')
  return configured
}

export function AlertSignup({ data, departureIso }: AlertSignupProps) {
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState('')

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const trimmed = email.trim()
    if (!trimmed) {
      setStatus('error')
      setErrorMsg('Enter an email address.')
      return
    }
    setStatus('submitting')
    setErrorMsg('')

    const payload: CreateAlertRequest = {
      email: trimmed,
      departureIso,
      thresholdKm: 20,
      ...(data.origin.id === 'origin-custom' || data.origin.id.startsWith('pt:')
        ? {
            originPoint: {
              lat: data.origin.position[1],
              lon: data.origin.position[0],
              label: data.origin.name,
            },
          }
        : { originId: data.origin.id }),
      ...(data.destination.id === 'destination-custom' || data.destination.id.startsWith('pt:')
        ? {
            destinationPoint: {
              lat: data.destination.position[1],
              lon: data.destination.position[0],
              label: data.destination.name,
            },
          }
        : { destinationId: data.destination.id }),
    }

    try {
      const base = getApiBase()
      const res = await fetch(`${base}/v1/alerts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
        setStatus('error')
        setErrorMsg(errBody?.error?.message ?? 'Could not create alert. Please try again.')
        return
      }
      setStatus('success')
      setEmail('')
    } catch {
      setStatus('error')
      setErrorMsg('Network error. Please try again.')
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      aria-label="Alert me if fog worsens"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '0.5rem',
        marginTop: '0.75rem',
        padding: '0.625rem 0.75rem',
        border: '1px solid var(--border, #d1d5db)',
        borderRadius: '0.5rem',
        fontSize: '0.875rem',
      }}
    >
      <label htmlFor="fog-alert-email" style={{ fontWeight: 500, marginRight: '0.25rem' }}>
        Alert me if fog worsens
      </label>
      {status === 'success' ? (
        <span role="status" style={{ color: '#047857', fontWeight: 500 }}>
          Check your inbox to confirm AWS SNS alerts
        </span>
      ) : (
        <>
          <input
            id="fog-alert-email"
            type="email"
            required
            placeholder="you@example.com"
            value={email}
            disabled={status === 'submitting'}
            onChange={(e) => {
              setEmail(e.target.value)
              if (status === 'error') setStatus('idle')
            }}
            style={{
              flex: '1 1 180px',
              minWidth: '160px',
              padding: '0.35rem 0.5rem',
              border: '1px solid var(--border, #d1d5db)',
              borderRadius: '0.375rem',
              fontSize: '0.875rem',
            }}
          />
          <button
            type="submit"
            disabled={status === 'submitting'}
            className="primary-btn"
            style={{ padding: '0.35rem 0.75rem', fontSize: '0.875rem' }}
          >
            {status === 'submitting' ? 'Saving...' : 'Notify me'}
          </button>
          {status === 'error' && errorMsg && (
            <span role="alert" style={{ width: '100%', color: '#b91c1c', fontSize: '0.8125rem' }}>
              {errorMsg}
            </span>
          )}
          <span style={{ width: '100%', color: 'var(--muted, #4b5563)', fontSize: '0.75rem' }}>
            Used only to send this alert; deleted after 7 days. / केवल यह अलर्ट भेजने के लिए उपयोग किया जाता है; 7 दिनों के बाद हटा दिया जाता है।
          </span>
        </>
      )}
    </form>
  )
}
