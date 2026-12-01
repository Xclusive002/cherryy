import { ImageResponse } from 'next/og'

export const alt = 'Cherryy, clear intentions and real connection'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        alignItems: 'center',
        background: '#0E0B2B',
        color: '#EDE9FF',
        display: 'flex',
        height: '100%',
        justifyContent: 'space-between',
        padding: '72px',
        width: '100%',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', maxWidth: '680px' }}>
        <div style={{ color: '#C9C6FF', fontSize: 28, marginBottom: 28 }}>Adults only · 18+</div>
        <div style={{ fontFamily: 'serif', fontSize: 94, fontWeight: 700, lineHeight: 1 }}>
          Cherryy
        </div>
        <div style={{ color: '#C9C6FF', fontSize: 30, marginTop: 24 }}>
          Clear intentions. Your pace.
        </div>
      </div>
      <div
        style={{
          background: '#2B3CFF',
          border: '14px solid #EDE9FF',
          height: 390,
          transform: 'rotate(8deg)',
          width: 255,
        }}
      />
    </div>,
    size,
  )
}
