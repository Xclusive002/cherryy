import Link from 'next/link'

export default function LandingDetails() {
  return (
    <div className="landing-details">
      <div aria-label="Cherryy at a glance" className="landing-signal">
        <span>Adults 18+</span>
        <span>Clear intentions</span>
        <span>Private by design</span>
      </div>

      <section aria-labelledby="landing-how-title" className="landing-how" id="how-it-works">
        <div className="landing-section-heading">
          <p className="landing-eyebrow">How it works</p>
          <h2 id="landing-how-title">Clarity first. The rest at your pace.</h2>
          <p>
            Cherryy makes it easier to meet adults who want the same kind of casual connection.
            Start with the details that matter to you.
          </p>
        </div>
        <ol className="landing-steps">
          <li>
            <span className="landing-step-number">1</span>
            <div>
              <h3>Make a profile</h3>
              <p>
                Share your name, age, a little about yourself, and clear photos. Your profile stays
                private while you finish setup.
              </p>
            </div>
          </li>
          <li>
            <span className="landing-step-number">2</span>
            <div>
              <h3>Set your intent</h3>
              <p>
                Choose who you want to meet, an age range, a distance, and the kind of connection
                that feels right now.
              </p>
            </div>
          </li>
          <li>
            <span className="landing-step-number">3</span>
            <div>
              <h3>Meet with mutual interest</h3>
              <p>
                Explore profiles shaped by your preferences. When you both like each other, a
                private chat opens.
              </p>
            </div>
          </li>
        </ol>
      </section>

      <section aria-label="Intent and location" className="landing-choice">
        <article className="landing-intent">
          <p className="landing-eyebrow">Say what you are here for</p>
          <h2>Less guessing. More good timing.</h2>
          <p>
            Set an intention that fits you. The feed can take it into account, and you can update
            your preferences as they change.
          </p>
          <ul aria-label="Available intentions" className="landing-intent-list">
            <li>Tonight</li>
            <li>This week</li>
            <li>Flexible</li>
            <li>Ongoing casual</li>
          </ul>
        </article>

        <article className="landing-location">
          <p className="landing-eyebrow">Choose your city</p>
          <h2>Local starts with you.</h2>
          <p>
            Cherryy is made with Nigerians in mind. The location picker puts Nigerian cities first,
            with locations across Africa and the rest of the world available too. Choose the city
            you want to explore and set your distance.
          </p>
          <div aria-label="Featured countries" className="landing-country-list">
            <span className="is-first">Nigeria</span>
            <span>Ghana</span>
            <span>South Africa</span>
            <span>Cameroon</span>
          </div>
          <p className="landing-location-note">
            People see a city and a broad distance band, never your exact coordinates.
          </p>
        </article>
      </section>

      <section aria-labelledby="landing-privacy-title" className="landing-privacy" id="privacy">
        <div className="landing-privacy-heading">
          <p className="landing-eyebrow">Privacy is part of the promise</p>
          <h2 id="landing-privacy-title">Be open about what you want. Keep the rest yours.</h2>
        </div>
        <dl className="landing-privacy-list">
          <div>
            <dt>Your date of birth</dt>
            <dd>
              Checked on the server to confirm you are 18+. It is never shown on your profile.
            </dd>
          </div>
          <div>
            <dt>Your location</dt>
            <dd>Other members see your city and a broad distance band, not a precise pin.</dd>
          </div>
          <div>
            <dt>Your photos</dt>
            <dd>Stored privately and shown to others only after they are approved.</dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="landing-safety-title" className="landing-safety" id="safety">
        <div className="landing-safety-heading">
          <p className="landing-eyebrow">Safety without the lecture</p>
          <h2 id="landing-safety-title">You stay in control of the connection.</h2>
        </div>
        <div className="landing-safety-copy">
          <p>
            Cherryy is for adults 18 and older. Age is verified during setup; email verification is
            optional and adds a purple check to your profile.
          </p>
          <p>
            If a conversation or profile does not feel right, block or report. You can also unmatch
            from a chat.
          </p>
          <p>
            Your profile stays out of discovery until you have completed setup and passed the
            server-side age check.
          </p>
        </div>
      </section>

      <section aria-labelledby="landing-faq-title" className="landing-faq" id="faq">
        <div className="landing-section-heading">
          <p className="landing-eyebrow">A few straight answers</p>
          <h2 id="landing-faq-title">Good to know before you start.</h2>
        </div>
        <div className="landing-faq-list">
          <details>
            <summary>Is Cherryy only for people in Nigeria?</summary>
            <p>
              Cherryy is made with Nigerians in mind, and the location picker starts with Nigerian
              cities. You can also choose locations in other countries.
            </p>
          </details>
          <details>
            <summary>Is Cherryy only for adults?</summary>
            <p>
              Yes. You must be 18 or older. Cherryy checks your date of birth on the server, and
              keeps it private from other members.
            </p>
          </details>
          <details>
            <summary>Do I have to verify my email?</summary>
            <p>
              No. Email verification is optional and adds a purple check. Your age check and
              completed profile are what make you eligible for discovery.
            </p>
          </details>
          <details>
            <summary>When can I start a chat?</summary>
            <p>A chat opens after you and another member have both liked each other.</p>
          </details>
          <details>
            <summary>What does my location show?</summary>
            <p>
              Members see your city and a broad distance band. Your exact coordinates and street
              address are not shared.
            </p>
          </details>
          <details>
            <summary>Why does a photo say “In review”?</summary>
            <p>
              New photos stay private while they are reviewed. Only approved photos can be shown to
              other members.
            </p>
          </details>
          <details>
            <summary>Can I change my profile later?</summary>
            <p>
              Yes. Edit your details and preferences from your profile. You can also manage
              visibility and take a break from discovery.
            </p>
          </details>
        </div>
      </section>

      <section aria-labelledby="landing-final-title" className="landing-final">
        <div>
          <p className="landing-eyebrow">A clear start</p>
          <h2 id="landing-final-title">Say what you want. See who meets you there.</h2>
        </div>
        <Link className="landing-final-link" href="#create-account">
          Create your account
        </Link>
      </section>
    </div>
  )
}
