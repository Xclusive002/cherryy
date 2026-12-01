import { useState } from 'react'
import {
  Avatar,
  Button,
  Chips,
  DuotonePhoto,
  EmptyState,
  Field,
  IntentTape,
  Select,
  Sheet,
  Skeleton,
  Toast,
} from './primitives'

const samplePhoto =
  'https://images.unsplash.com/photo-1530785602389-07594beb8b73?auto=format&fit=crop&w=960&q=85'

export default function DesignShowcase() {
  const [selectedChips, setSelectedChips] = useState(['Clear plans'])
  const [showToast, setShowToast] = useState(true)
  const [matched, setMatched] = useState(false)

  return (
    <main className="cherry-design-page">
      <header className="cherry-design-heading">
        <p className="cherry-kicker">Design room</p>
        <h1>Last call, in pieces.</h1>
        <p>Primitives and interaction states for Cherryy’s late-evening world.</p>
      </header>

      <section className="cherry-design-section" aria-labelledby="primitive-heading">
        <h2 id="primitive-heading">The pieces</h2>
        <div className="cherry-design-grid">
          <Sheet heading="Buttons">
            <div className="cherry-showcase-stack">
              <Button onClick={() => setShowToast(true)}>Send like</Button>
              <Button variant="quiet">Keep looking</Button>
              <Button variant="destructive">Unmatch</Button>
            </div>
          </Sheet>

          <Sheet heading="Labels and photo">
            <div className="cherry-design-photo">
              <DuotonePhoto src={samplePhoto} alt="Sample profile portrait" />
              <IntentTape>Clear plans, tonight</IntentTape>
            </div>
            <Avatar name="Amara" src={samplePhoto} />
            <Avatar name="No photo" size="small" />
          </Sheet>

          <Sheet heading="Fields">
            <div className="cherry-showcase-stack">
              <Field label="Display name" placeholder="How should we call you?" />
              <Select
                label="Distance"
                defaultValue="nearby"
                options={[
                  { label: 'Nearby', value: 'nearby' },
                  { label: 'A little farther', value: 'farther' },
                ]}
              />
              <Chips
                label="What matters to you?"
                options={['Clear plans', 'Good conversation', 'A little spontaneity']}
                selected={selectedChips}
                onChange={setSelectedChips}
              />
            </div>
          </Sheet>

          <Sheet heading="Feedback and loading">
            <div className="cherry-showcase-stack">
              {showToast && <Toast>Like sent. You’ll hear when it’s mutual.</Toast>}
              <Toast tone="error">Your message could not send. Try again.</Toast>
              <Skeleton shape="text" />
              <Skeleton shape="circle" />
              <Skeleton shape="photo" />
              <EmptyState heading="No one new, for now">
                Widen your distance to meet more people nearby.
                <Button variant="quiet">Change distance</Button>
              </EmptyState>
            </div>
          </Sheet>
        </div>
      </section>

      <section className="cherry-design-section" aria-labelledby="discovery-heading">
        <h2 id="discovery-heading">Discovery, match, conversation</h2>
        <div className="cherry-flow-preview">
          <article className={`cherry-discovery-card ${matched ? 'is-matching' : ''}`}>
            <DuotonePhoto src={samplePhoto} alt="Amara, a sample Cherryy profile" />
            <div className="cherry-discovery-card-copy">
              <IntentTape>Something easy, this week</IntentTape>
              <h3>Amara, 29</h3>
              <p>Lagos · under 5 km</p>
            </div>
          </article>
          {matched ? (
            <section className="cherry-match-state" aria-live="polite">
              <Avatar name="Amara" src={samplePhoto} size="large" />
              <span className="cherry-match-flash" aria-hidden="true" />
              <p>It’s a match</p>
              <Button onClick={() => setMatched(false)}>Say hello</Button>
            </section>
          ) : (
            <div className="cherry-flow-actions">
              <Button variant="quiet" onClick={() => setMatched(false)}>
                Pass
              </Button>
              <Button onClick={() => setMatched(true)}>Send like</Button>
            </div>
          )}
          <section className="cherry-chat-preview" aria-label="Sample conversation">
            <header>
              <Avatar name="Amara" src={samplePhoto} />
              <strong>Amara</strong>
            </header>
            <div className="cherry-chat-timeline">
              <p className="cherry-message cherry-message--received">
                What kind of evening are you after?
              </p>
              <p className="cherry-message cherry-message--sent">Something relaxed. You?</p>
              <p className="cherry-chat-helper">Say what you’re up for.</p>
            </div>
            <Field label="Message" placeholder="Write a message" />
          </section>
        </div>
      </section>
    </main>
  )
}
